import { expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const SCREENSHOT_DIR =
  process.env.QB_SCREENSHOT_DIR || path.join(os.tmpdir(), 'qb012-r1')

test.beforeAll(() => {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true })
})

async function setHindi(page: import('@playwright/test').Page) {
  await page.addInitScript(() => {
    localStorage.setItem('queless_language', 'hi')
  })
}

async function mockAuthGuest(page: import('@playwright/test').Page) {
  await page.route('**/api/v1/auth/refresh', (route) =>
    route.fulfill({ status: 401, contentType: 'application/json', body: '{"detail":"unauth"}' })
  )
  await page.route('**/api/v1/auth/google/config', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ enabled: false, client_id: null }),
    })
  )
}

async function mockDirectoryEmpty(page: import('@playwright/test').Page) {
  await page.route('**/api/v1/directory/cities**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
  )
  await page.route('**/api/v1/directory/facilities**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ items: [], total: 0, limit: 12, offset: 0 }),
    })
  )
}

async function mockAuthUser(
  page: import('@playwright/test').Page,
  role: 'ADMIN' | 'OPERATOR' | 'CITIZEN'
) {
  const user = {
    id: `user-${role.toLowerCase()}`,
    email: `${role.toLowerCase()}@example.test`,
    full_name: role === 'ADMIN' ? 'प्रशासक परीक्षण' : 'ऑपरेटर परीक्षण',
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
      body: JSON.stringify({ csrf_token: 'mock-csrf' }),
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
        access_token: 'fake-qb012-r1-token',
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
}

test.describe('QB-012-R1 — Hindi Localization, Simulation Sandbox & Structured Errors', () => {
  test('1. Language switching, html[lang], persistence & English regression', async ({ page }) => {
    await mockDirectoryEmpty(page)
    await mockAuthGuest(page)

    await page.goto('/')
    await page.evaluate(() => localStorage.clear())
    await page.reload()

    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await expect(page.locator('h1')).toContainText('Arrive prepared. Spend less time waiting.')

    await page.locator('#language-select').selectOption('hi')
    await expect(page.locator('html')).toHaveAttribute('lang', 'hi')
    await expect(page.locator('h1')).toContainText('तैयार होकर पहुँचें')

    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('lang', 'hi')
    await expect(page.locator('#language-select')).toHaveValue('hi')
    await expect(page.locator('h1')).toContainText('तैयार होकर पहुँचें')

    const bodyText = await page.locator('body').innerText()
    expect(bodyText).not.toContain('सटीक')
    expect(bodyText).not.toMatch(/[०-९]/)

    await page.locator('#language-select').selectOption('en')
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await expect(page.locator('h1')).toContainText('Arrive prepared. Spend less time waiting.')
  })

  test('2. Citizen routes & Privacy Notice DRAFT semantic parity (incl. anonymization)', async ({
    page,
  }) => {
    await setHindi(page)
    await mockDirectoryEmpty(page)
    await mockAuthGuest(page)

    await page.setViewportSize({ width: 1366, height: 900 })
    await page.goto('/')
    await expect(page.locator('h1')).toContainText('तैयार होकर पहुँचें')
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'home-hi-light-1366.png') })

    await page.locator('#btn-theme-toggle').click()
    await expect(page.locator('html')).toHaveClass(/dark/)
    await page.waitForTimeout(300)
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'home-hi-dark-1366.png') })
    await page.locator('#btn-theme-toggle').click()

    await page.goto('/discover')
    await expect(page.locator('body')).toContainText('यहाँ अभी किसी सेवा केंद्र की जानकारी उपलब्ध नहीं है।')

    await page.goto('/help')
    await expect(page.locator('h1')).toContainText('सहायता')

    await page.goto('/privacy')
    await expect(page.locator('body')).toContainText('प्रारूप (DRAFT)')
    await expect(page.locator('body')).toContainText('स्वचालित सफ़ाई')
    await expect(page.locator('body')).toContainText('अनामीकरण')
    await expect(page.locator('body')).toContainText('अनुमोदन हेतु लंबित')

    await page.goto('/tokens')
    await expect(page.locator('body')).toContainText('अपना टोकन देखने के लिए साइन इन करें')

    await page.goto('/auth')
    await expect(page.locator('body')).toContainText('QueuelessBharat में साइन इन करें')
    await expect(page.locator('body')).toContainText('नागरिकता या सरकारी आईडी सत्यापित नहीं करता')

    await page.goto('/non-existent-route-qb012')
    await expect(page.locator('body')).toContainText('पृष्ठ नहीं मिला')

    await page.goto('/display')
    await expect(page).toHaveTitle(/कतार डिस्प्ले/)
  })

  test('3. Structured error localization: 429 exact retry, 500 server error, 401 invalid login', async ({
    page,
  }) => {
    await setHindi(page)
    await mockAuthGuest(page)

    // 3a. HTTP 429 preserves exact Retry-After seconds on Partner summary
    // (tested thoroughly in test 4; here test Discover 429 vs 500)
    await page.route('**/api/v1/directory/cities**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([{ city: 'Pune', state: 'Maharashtra', facility_count: 1 }]),
      })
    )
    await page.route('**/api/v1/directory/facilities**', (route) =>
      route.fulfill({
        status: 429,
        headers: {
          'Retry-After': '15',
          'Access-Control-Expose-Headers': 'Retry-After',
        },
        contentType: 'application/json',
        body: JSON.stringify({ detail: 'Rate limit exceeded' }),
      })
    )
    await page.goto('/discover')
    await expect(page.locator('body')).toContainText('बहुत अधिक अनुरोध')

    // 3b. HTTP 500 must NOT claim internet failure
    await page.unroute('**/api/v1/directory/facilities**')
    await page.route('**/api/v1/directory/facilities**', (route) =>
      route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ detail: 'Internal Server Error: SQLSTATE 42703 traceback' }),
      })
    )
    await page.goto('/discover')
    await expect(page.locator('body')).toContainText('जानकारी प्राप्त करने में समस्या हुई')
    await expect(page.locator('body')).not.toContainText('SQLSTATE')
    await expect(page.locator('body')).not.toContainText('इंटरनेट कनेक्शन')

    // 3b-ii. Genuine network failure MUST report internet connectivity message
    await page.unroute('**/api/v1/directory/facilities**')
    await page.route('**/api/v1/directory/facilities**', (route) => route.abort('failed'))
    await page.goto('/discover')
    await expect(page.locator('body')).toContainText('इंटरनेट कनेक्शन')

    // 3c. Invalid login credentials (HTTP 401 on /auth/login) must NOT say session expired
    await page.route('**/api/v1/auth/csrf**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ csrf_token: 'mock-csrf' }),
      })
    )
    await page.route('**/api/v1/auth/login', (route) =>
      route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ detail: 'Invalid email or password' }),
      })
    )
    await page.goto('/auth')
    await page.getByRole('tab', { name: 'ईमेल साइन इन' }).click()
    await page.locator('#auth-page-email').fill('bad@example.test')
    await page.locator('#auth-page-password').fill('wrongpass123')
    await page.locator('form button[type="submit"]').click()
    await expect(page.locator('body')).toContainText('ईमेल या पासवर्ड सही नहीं है')
    await expect(page.locator('body')).not.toContainText('आपका सत्र समाप्त हो गया')
  })

  test('4. Partner Portal & Control Center Hindi UI, titles, summary counts, and 429 retry', async ({
    page,
  }) => {
    await setHindi(page)
    await mockAuthUser(page, 'ADMIN')

    const mockFacility = {
      id: 'fac-1',
      name: 'Sample Clinic Pune',
      slug: 'sample-clinic-pune',
      city: 'Pune',
      category: 'hospital',
      ownership_type: 'government',
      verification_status: 'verified',
      publication_status: 'published',
      partnership_status: 'active_partner',
      is_simulated: false,
      timezone: 'Asia/Kolkata',
    }

    await page.route('**/api/v1/operations/me/scope**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user_id: 'user-admin',
          global_role: 'ADMIN',
          is_admin: true,
          memberships: [
            {
              membership_id: 'mem-1',
              facility_id: 'fac-1',
              facility_name: mockFacility.name,
              facility_slug: mockFacility.slug,
              city: 'Pune',
              state: 'Maharashtra',
              facility_role: 'FACILITY_MANAGER',
              assigned_service_id: null,
              partnership_status: 'active_partner',
              publication_status: 'published',
              data_provenance: 'unverified',
              active_counter_assignment: null,
            },
          ],
          legacy_simulated_service: null,
          admin_facilities: [
            {
              id: 'fac-1',
              name: mockFacility.name,
              slug: mockFacility.slug,
              city: 'Pune',
              state: 'Maharashtra',
              partnership_status: 'active_partner',
              publication_status: 'published',
              data_provenance: 'unverified',
            },
          ],
        }),
      })
    )
    await page.route('**/api/v1/operations/facilities/fac-1/summary**', (route) =>
      route.fulfill({
        status: 429,
        headers: {
          'Retry-After': '30',
          'Access-Control-Expose-Headers': 'Retry-After',
        },
        contentType: 'application/json',
        body: JSON.stringify({ detail: 'Rate limit exceeded for operator_read' }),
      })
    )
    await page.route('**/api/v1/operations/facilities/fac-1/counters**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
    )
    await page.route('**/api/v1/operations/facilities/fac-1/services**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
    )
    // Register catch-all FIRST so specific summary route wins (Playwright routes match LIFO).
    await page.route('**/api/v1/admin/**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [], total: 0, limit: 20, offset: 0 }),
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
    await page.route('**/api/v1/health**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          status: 'ok',
          database: 'connected',
          environment: 'development',
          schema_status: 'ready',
        }),
      })
    )

    await page.setViewportSize({ width: 1366, height: 900 })
    await page.goto('/partner')
    await expect(page).toHaveTitle(/सारांश — पार्टनर पोर्टल/)
    await expect(page.locator('body')).toContainText('बहुत अधिक अनुरोध')
    await expect(page.locator('body')).toContainText('30 सेकंड')
    await expect(page.locator('body')).toContainText('डेस्क सेवा: निर्धारित सेवा')
    await expect(page.locator('body')).not.toContainText('Rate limit reached')
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'partner-hi-light-1366.png') })

    await page.goto('/partner/counters')
    await expect(page).toHaveTitle(/काउंटर — पार्टनर पोर्टल/)

    await page.goto('/control')
    await expect(page).toHaveTitle(/सारांश — कंट्रोल सेंटर/)
    await expect(page.locator('body')).not.toContainText('undefined')
    await expect(page.locator('body')).toContainText('सक्रिय पार्टनर')
    await expect(page.locator('body')).toContainText('नया केंद्र जोड़ें')
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'control-hi-light-1366.png') })

    await page.goto('/control/system-health')
    await expect(page).toHaveTitle(/सिस्टम स्वास्थ्य — कंट्रोल सेंटर/)
  })

  test('5. Simulation Sandbox backend-consistent Hindi scenarios (no conditional skips)', async ({
    page,
  }) => {
    await setHindi(page)
    await mockAuthGuest(page)

    const facId = 'sim-fac-1'
    const svcId = 'sim-svc-1'

    let queuePayload: { status: number; headers?: Record<string, string>; body: unknown } = {
      status: 200,
      body: {
        service_id: svcId,
        people_ahead: 5,
        active_counters: 2,
        queue_state: { waiting_count: 5, in_service_count: 2, active_counters: 2 },
        operational_status: {
          status: 'QUEUE_ACTIVE',
          is_counter_open: true,
          open_counters: 2,
          occupied_counters: 2,
          available_counters: 0,
          counter_capacity_verified: true,
          immediate_service_possible: false,
          message: '5 participant(s) waiting across 2 active counter(s).',
        },
        estimated_wait: {
          is_available: true,
          lower_minutes: 6.4,
          upper_minutes: 12.4,
          expected_minutes: 9.4,
          confidence: 'LOW',
          sample_size: 6,
          supporting_signals: {
            service_rate_per_hour: 12.5,
            simulation_notice: 'DEMO / SIMULATED DATA — Not live queue measurements',
          },
        },
        is_simulated: true,
      },
    }

    let planPayload: { status: number; headers?: Record<string, string>; body: unknown } = {
      status: 200,
      body: {
        service_id: svcId,
        service_name: 'Driving Licence Renewal',
        location_name: 'Pune Demo Civic Office',
        city: 'Pune',
        is_simulated: true,
        arrival_window: {
          is_recommended: false,
          confidence: 'LOW',
          reason: 'Latest queue telemetry is stale.',
          assumptions: [],
          disclaimer: 'Sample advisory only.',
        },
        document_checklist: {
          service_id: svcId,
          service_name: 'Driving Licence Renewal',
          verification_status: 'UNVERIFIED',
          has_verified_checklist: false,
          disclaimer: 'Unverified checklist disclaimer.',
          items: [],
        },
      },
    }

    // Register broader /locations FIRST so /locations/cities wins (Playwright routes match LIFO).
    await page.route('**/api/v1/locations**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            id: facId,
            name: 'Pune Demo Civic Office',
            category: 'rto',
            address: '123 Shivaji Nagar, Pune',
            city: 'Pune',
            state: 'Maharashtra',
            latitude: 18.5314,
            longitude: 73.8446,
            status: 'active',
          },
        ]),
      })
    )
    await page.route('**/api/v1/locations/cities**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(['Pune']) })
    )
    await page.route('**/api/v1/services**', (route) => {
      const url = route.request().url()
      if (url.includes('/queue-status')) {
        return route.fulfill({
          status: queuePayload.status,
          headers: queuePayload.headers,
          contentType: 'application/json',
          body: JSON.stringify(queuePayload.body),
        })
      }
      if (url.includes('/visit-plan')) {
        return route.fulfill({
          status: planPayload.status,
          headers: planPayload.headers,
          contentType: 'application/json',
          body: JSON.stringify(planPayload.body),
        })
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            id: svcId,
            location_id: facId,
            name: 'Driving Licence Renewal',
            description: 'Simulated service desk',
            status: 'active',
          },
        ]),
      })
    })

    // Scenario A: QUEUE_ACTIVE (5 waiting, 2 active), LOW 6.4–12.4 min, stale arrival, unverified checklist
    await page.setViewportSize({ width: 1366, height: 900 })
    await page.goto('/simulation')
    await expect(page.locator('#simulation-notice-banner')).toBeVisible()
    await expect(page).toHaveTitle(/सिमुलेशन सैंडबॉक्स/)
    await expect(page.locator('#btn-check-queue')).toContainText('कतार देखें')
    await expect(page.locator('#demo-wait-projection')).toContainText('कतार चालू है')
    await expect(page.locator('#demo-wait-projection')).toContainText(
      '5 लोग कतार में हैं और 2 काउंटर सक्रिय हैं।'
    )
    await expect(page.locator('#demo-people-ahead')).toHaveText('5')
    await expect(page.locator('#demo-active-counters')).toHaveText('2')
    await expect(page.locator('#demo-wait-projection')).toContainText('6.4–12.4')
    await expect(page.locator('#demo-wait-projection')).toContainText('कम')
    await page.locator('#demo-wait-projection summary').click()
    await expect(page.locator('#demo-wait-projection')).toContainText('विवरण छिपाएँ')
    await expect(page.locator('#demo-wait-projection')).toContainText('सिमुलेटेड डेटा')
    await expect(page.locator('body')).toContainText('कतार की ताज़ा जानकारी उपलब्ध नहीं है')
    await expect(page.locator('body')).toContainText('असत्यापित / डेमो सेवा')
    await expect(page.locator('body')).toContainText('सत्यापित दस्तावेज़ सूची अभी उपलब्ध नहीं है')
    await expect(page.locator('#citizen-token-desk-section')).toContainText('नागरिक साइन इन आवश्यक')
    await expect(page.locator('#citizen-token-desk-section')).toContainText('डिजिटल')
    const txtA = await page.locator('body').innerText()
    expect(txtA).not.toContain('सटीक')
    expect(txtA).not.toMatch(/[०-९]/)
    expect(txtA).not.toContain('5 participant(s)')

    // Scenario B: Available estimate + eligible arrival window + ALL 5 exact backend assumptions
    queuePayload = {
      status: 200,
      body: {
        service_id: svcId,
        people_ahead: 4,
        active_counters: 2,
        queue_state: { waiting_count: 4, in_service_count: 2, active_counters: 2 },
        operational_status: {
          status: 'QUEUE_ACTIVE',
          is_counter_open: true,
          open_counters: 2,
          occupied_counters: 2,
          available_counters: 0,
          counter_capacity_verified: true,
          immediate_service_possible: false,
          message: '4 participant(s) waiting across 2 active counter(s).',
        },
        estimated_wait: {
          is_available: true,
          lower_minutes: 14.0,
          upper_minutes: 28.0,
          expected_minutes: 18.0,
          confidence: 'MEDIUM',
          sample_size: 16,
          freshness_seconds: 18,
          supporting_signals: {
            avg_service_time_minutes: 9.0,
            service_rate_per_hour: 13.3,
          },
        },
        is_simulated: true,
      },
    }
    planPayload = {
      status: 200,
      body: {
        service_id: svcId,
        service_name: 'Driving Licence Renewal',
        location_name: 'Pune Demo Civic Office',
        city: 'Pune',
        is_simulated: true,
        arrival_window: {
          is_recommended: true,
          confidence: 'MEDIUM',
          window_start_minutes: 10,
          window_end_minutes: 26,
          suggested_arrival_text: 'Within 10–26 minutes',
          data_freshness_seconds: 18,
          assumptions: [
            'Assumes active counter count (2 open desks) remains consistent.',
            'All active counters are currently occupied; wait estimate reflects expected counter turnover.',
            'Based on recent empirical service throughput (~9.0 minutes per citizen).',
            'Assumes steady queue clearance without unforeseen high-priority emergency cases.',
            'Subject to facility operating hours and scheduled staff lunch/tea breaks.',
          ],
          disclaimer:
            'This arrival window is a statistical projection based on recent counter throughput, NOT an appointment or guarantee of service.',
        },
        document_checklist: {
          service_id: svcId,
          service_name: 'Driving Licence Renewal',
          verification_status: 'VERIFIED',
          has_verified_checklist: true,
          source_title: 'Parivahan Sewa',
          verification_date: '2026-01-15',
          disclaimer: 'Completing this checklist does not guarantee approval or service.',
          items: [
            {
              id: 'doc-1',
              name: 'आधार कार्ड / पहचान पत्र',
              description: 'पता और पहचान के प्रमाण के लिए।',
              requirement_type: 'BOTH_ORIGINAL_AND_PHOTOCOPY',
              is_mandatory: true,
            },
          ],
        },
      },
    }
    await page.goto('/simulation')
    await expect(page.locator('#smart-visit-planner-section')).toContainText(
      'अगले 10–26 मिनट में पहुँचें।'
    )
    await expect(page.locator('#smart-visit-planner-section')).not.toContainText(
      'Within 10–26 minutes'
    )
    await expect(page.locator('#smart-visit-planner-section')).toContainText('मध्यम')
    await page.locator('#smart-visit-planner-section summary').click()
    await expect(page.locator('#smart-visit-planner-section')).toContainText('विवरण छिपाएँ')
    const assumptionTexts = await page
      .locator('#smart-visit-planner-section details ul li')
      .allInnerTexts()
    expect(assumptionTexts).toHaveLength(5)
    expect(new Set(assumptionTexts).size).toBe(5)
    expect(assumptionTexts[0]).toContain('2 सक्रिय काउंटर')
    expect(assumptionTexts[1]).toContain('व्यस्त')
    expect(assumptionTexts[2]).toContain('9.0 मिनट')
    expect(assumptionTexts[3]).toContain('आपात या प्राथमिकता')
    expect(assumptionTexts[4]).toContain('लंच या चाय ब्रेक')
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'sim-r3-light-1366.png'), fullPage: true })

    // Verify clean English restoration of structured arrival window & assumptions
    await page.locator('#language-select').selectOption('en')
    await expect(page.locator('#smart-visit-planner-section')).toContainText(
      'Within 10–26 minutes'
    )
    await expect(page.locator('#smart-visit-planner-section')).toContainText(
      'Assumes active counter count (2 open desks) remains consistent.'
    )
    await page.locator('#language-select').selectOption('hi')
    await expect(page.locator('#smart-visit-planner-section')).toContainText(
      'अगले 10–26 मिनट में पहुँचें।'
    )

    // Scenario C: ALL_COUNTERS_OCCUPIED with 0 waiting, valid non-zero wait projection,
    // and unavailable arrival recommendation when confidence/variance fails eligibility
    queuePayload = {
      status: 200,
      body: {
        service_id: svcId,
        people_ahead: 0,
        active_counters: 2,
        queue_state: { waiting_count: 0, in_service_count: 2, active_counters: 2 },
        operational_status: {
          status: 'ALL_COUNTERS_OCCUPIED',
          is_counter_open: true,
          open_counters: 2,
          occupied_counters: 2,
          available_counters: 0,
          counter_capacity_verified: true,
          immediate_service_possible: false,
          message: 'All 2 active counter(s) are currently occupied; immediate service is not available.',
        },
        estimated_wait: {
          is_available: true,
          lower_minutes: 5.0,
          upper_minutes: 12.0,
          expected_minutes: 8.5,
          confidence: 'LOW',
          sample_size: 4,
          freshness_seconds: 15,
        },
        is_simulated: true,
      },
    }
    planPayload = {
      status: 200,
      body: {
        service_id: svcId,
        service_name: 'Driving Licence Renewal',
        location_name: 'Pune Demo Civic Office',
        city: 'Pune',
        is_simulated: true,
        arrival_window: {
          is_recommended: false,
          confidence: 'LOW',
          data_freshness_seconds: 15,
          reason:
            'Throughput variance is currently high or sample baseline is small. Arrival window cannot be reliably projected.',
          assumptions: [],
          disclaimer: 'Advisory only.',
        },
        document_checklist: {
          service_id: svcId,
          service_name: 'Driving Licence Renewal',
          verification_status: 'VERIFIED',
          has_verified_checklist: true,
          source_title: 'Parivahan Sewa',
          verification_date: '2026-01-15',
          disclaimer: 'Completing this checklist does not guarantee approval or service.',
          items: [],
        },
      },
    }
    await page.goto('/simulation')
    await expect(page.locator('#demo-wait-projection')).toContainText(
      'सभी 2 सक्रिय काउंटर अभी व्यस्त हैं; तुरंत सेवा उपलब्ध नहीं है।'
    )
    await expect(page.locator('#demo-people-ahead')).toHaveText('0')
    await expect(page.locator('#demo-wait-projection')).toContainText('5–12')
    await expect(page.locator('#smart-visit-planner-section')).toContainText(
      'उतार-चढ़ाव या कम डेटा'
    )
    await expect(page.locator('#smart-visit-planner-section')).not.toContainText(
      'अगले 10–26 मिनट में पहुँचें।'
    )

    // Scenario C: COUNTER_AVAILABILITY_UNVERIFIED (inferred counters, 0 waiting)
    queuePayload = {
      status: 200,
      body: {
        service_id: svcId,
        people_ahead: 0,
        active_counters: 2,
        operational_status: {
          status: 'COUNTER_AVAILABILITY_UNVERIFIED',
          is_counter_open: true,
          open_counters: 2,
          occupied_counters: 0,
          available_counters: null,
          counter_capacity_verified: false,
          immediate_service_possible: false,
          message: 'Active counter count is inferred from crowd observations.',
        },
        estimated_wait: { is_available: false, reason: 'Insufficient observations.' },
        is_simulated: true,
      },
    }
    await page.locator('#btn-check-queue').click()
    await expect(page.locator('#demo-wait-projection')).toContainText('काउंटर उपलब्धता अपुष्ट')
    await expect(page.locator('#demo-wait-projection')).toContainText('लोगों की रिपोर्ट पर आधारित')

    // Scenario D: COUNTERS_HALTED (0 open counters)
    queuePayload = {
      status: 200,
      body: {
        service_id: svcId,
        people_ahead: 3,
        active_counters: 0,
        operational_status: {
          status: 'COUNTERS_HALTED',
          is_counter_open: false,
          open_counters: 0,
          occupied_counters: 0,
          available_counters: 0,
          counter_capacity_verified: true,
          immediate_service_possible: false,
          message: 'All service counters are currently closed or halted.',
        },
        estimated_wait: { is_available: false, reason: 'No active counter open.' },
        is_simulated: true,
      },
    }
    await page.locator('#btn-check-queue').click()
    await expect(page.locator('#demo-wait-projection')).toContainText('काउंटर रुके हुए हैं')
    await expect(page.locator('#demo-wait-projection')).toContainText(
      'सभी सेवा काउंटर अभी बंद या रुके हुए हैं।'
    )

    // Scenario E: HTTP 429 with Retry-After on queue-status & HTTP 500 on visit-plan
    queuePayload = {
      status: 429,
      headers: {
        'Retry-After': '22',
        'Access-Control-Expose-Headers': 'Retry-After',
      },
      body: { detail: 'Rate limit exceeded' },
    }
    planPayload = {
      status: 500,
      body: { detail: 'Internal Server Error: SQLSTATE 42703' },
    }
    await page.goto('/simulation')
    await expect(page.locator('body')).toContainText('22 सेकंड')
    await expect(page.locator('#smart-visit-planner-section')).toContainText(
      'जानकारी प्राप्त करने में समस्या हुई'
    )
    await expect(page.locator('#smart-visit-planner-section')).not.toContainText('SQLSTATE')
    await expect(page.locator('#smart-visit-planner-section')).not.toContainText('इंटरनेट कनेक्शन')
  })

  test('6. Responsive overflow sweep (360px–1920px) & 200% zoom equivalent in Hindi', async ({
    page,
  }) => {
    await setHindi(page)
    await mockAuthGuest(page)
    await mockDirectoryEmpty(page)

    const viewports = [
      { width: 360, height: 800 },
      { width: 390, height: 844 },
      { width: 768, height: 1024 },
      { width: 1024, height: 768 },
      { width: 1366, height: 768 },
      { width: 1920, height: 1080 },
      // 1366x768 @ 200% browser zoom yields ~683x384 CSS viewport
      { width: 683, height: 384 },
    ]

    for (const vp of viewports) {
      await page.setViewportSize(vp)
      for (const route of ['/', '/discover', '/help']) {
        await page.goto(route)
        await expect(page.locator('html')).toHaveAttribute('lang', 'hi')
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth
        )
        expect(overflow, `Overflow at ${vp.width}px on ${route}`).toBeLessThanOrEqual(2)
      }
      if (vp.width === 360) {
        await page.goto('/')
        await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'home-hi-mobile-360.png') })
      }
      if (vp.width === 683) {
        await page.goto('/')
        await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'home-hi-zoom200.png') })
      }
    }
  })

  test('7. Partner Reports & Control Analytics Hindi UI, KPIs, table headers & mobile wrapping', async ({
    page,
  }) => {
    await setHindi(page)
    await mockAuthUser(page, 'ADMIN')

    await page.route('**/api/v1/operations/me/scope**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user_id: 'user-admin',
          global_role: 'ADMIN',
          is_admin: true,
          memberships: [
            {
              membership_id: 'mem-1',
              facility_id: 'fac-1',
              facility_name: 'Pune Civic Center',
              facility_slug: 'pune-civic-center',
              city: 'Pune',
              state: 'Maharashtra',
              facility_role: 'FACILITY_MANAGER',
              assigned_service_id: null,
              partnership_status: 'active_partner',
              publication_status: 'published',
              data_provenance: 'unverified',
              active_counter_assignment: null,
            },
          ],
          legacy_simulated_service: null,
          admin_facilities: [
            {
              id: 'fac-1',
              name: 'Pune Civic Center',
              slug: 'pune-civic-center',
              city: 'Pune',
              state: 'Maharashtra',
              partnership_status: 'active_partner',
              publication_status: 'published',
              data_provenance: 'unverified',
            },
          ],
        }),
      })
    )
    await page.route('**/api/v1/operations/facilities/fac-1/summary**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          facility: {
            id: 'fac-1',
            name: 'Pune Civic Center',
            slug: 'pune-civic-center',
            city: 'Pune',
            state: 'Maharashtra',
            timezone: 'Asia/Kolkata',
            partnership_status: 'active_partner',
            publication_status: 'published',
            verification_status: 'verified',
            data_provenance: 'unverified',
            is_live_queue_eligible: true,
          },
          waiting_count: 3,
          called_count: 1,
          in_service_count: 2,
          counters_total: 4,
          counters_active: 3,
          counters_staffed: 2,
          counters_paused: 1,
          counters_maintenance: 0,
          services_total: 2,
          services_available: 2,
          services_paused: 0,
          attention_notices: [],
          active_staff_count: 2,
          readiness_summary: { ready_for_activation: true, failed_checks: [] },
        }),
      })
    )
    await page.route('**/api/v1/operations/facilities/fac-1/services**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
    )
    await page.route('**/api/v1/operations/facilities/fac-1/reports/summary**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          facility: {
            id: 'fac-1',
            name: 'Pune Civic Center',
            provenance_classification: 'non_simulated',
          },
          window: {
            start_date: '2026-12-23',
            end_date: '2026-12-29',
            inclusive_days: 7,
            resolved_timezone: 'Asia/Kolkata',
            timezone_fallback_applied: false,
          },
          data_quality: { warnings: [] },
          current_snapshot: {
            total_counters: 4,
            active_counters_now: 3,
            staffed_active_counters_now: 2,
            unstaffed_active_counters_now: 1,
            paused_counters_now: 1,
            maintenance_counters_now: 0,
            waiting_now: 3,
            called_now: 1,
            in_service_now: 2,
          },
          intake_cohort: {
            total_issued: 25,
            in_flight_count: 5,
            terminal_outcome_count: 20,
            completed_count: 18,
            cancelled_count: 1,
            no_show_count: 1,
            legacy_without_issued_date_in_window: 0,
            completion_rate: {
              rate: 0.9,
              status: 'sufficient',
              numerator_completed: 18,
              denominator_terminal: 20,
              in_flight_count: 5,
            },
          },
          completion_activity: {
            completed_sessions: 18,
            total_queue_wait: {
              avg_seconds: 420,
              median_seconds: 390,
              p95_seconds: 780,
              sample_count: 18,
              low_sample_threshold: 10,
              is_low_sample: false,
              status: 'sufficient',
              excluded_missing_count: 0,
              excluded_negative_count: 0,
            },
            first_call_wait: {
              avg_seconds: 360,
              median_seconds: 330,
              p95_seconds: 660,
              sample_count: 18,
              low_sample_threshold: 10,
              is_low_sample: false,
              status: 'sufficient',
              excluded_missing_count: 0,
              excluded_negative_count: 0,
            },
            service_duration: {
              avg_seconds: 300,
              median_seconds: 280,
              p95_seconds: 480,
              sample_count: 18,
              low_sample_threshold: 10,
              is_low_sample: false,
              status: 'sufficient',
              excluded_missing_count: 0,
              excluded_negative_count: 0,
            },
          },
        }),
      })
    )
    await page.route('**/api/v1/operations/facilities/fac-1/reports/daily**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [] }),
      })
    )
    await page.route('**/api/v1/admin/analytics/overview**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          window: {
            start_date: '2026-12-23',
            end_date: '2026-12-29',
            inclusive_days: 7,
            environment: 'development',
            is_production_telemetry: false,
          },
          data_quality: { warnings: [] },
          provenance_summary: {
            non_simulated_facilities: 2,
            mixed_provenance_facilities: 0,
            fully_simulated_facilities: 1,
          },
          directory_posture: {
            active_partners: 2,
            published_listings: 2,
            verified_listings: 1,
            onboarding_partners: 0,
            partner_requested: 0,
            draft_listings: 0,
            archived_listings: 0,
            unpartnered_facilities: 0,
            suspended_partners: 0,
            overlap_note: 'Categories overlap.',
          },
          intake_cohort: {
            total_issued: 40,
            in_flight_count: 4,
            terminal_outcome_count: 36,
            completed_count: 30,
            cancelled_count: 4,
            no_show_count: 2,
            completion_rate: {
              rate: 0.833,
              status: 'sufficient',
              numerator_completed: 30,
              denominator_terminal: 36,
              in_flight_count: 4,
            },
          },
          completion_activity: {
            completed_sessions: 30,
            total_queue_wait: {
              avg_seconds: 300,
              median_seconds: 270,
              p95_seconds: 600,
              sample_count: 30,
              low_sample_threshold: 10,
              is_low_sample: false,
              status: 'sufficient',
              excluded_missing_count: 0,
              excluded_negative_count: 0,
            },
          },
          current_snapshot: {
            staffed_active_counters_now: 3,
            active_counters_now: 4,
            unstaffed_active_counters_now: 1,
          },
          simulated_totals: null,
          mixed_provenance_totals: null,
        }),
      })
    )
    await page.route('**/api/v1/admin/analytics/facilities**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: [
            {
              facility_id: 'fac-1',
              name: 'Pune Civic Center',
              city: 'Pune',
              state: 'Maharashtra',
              partnership_status: 'active_partner',
              publication_status: 'published',
              provenance_classification: 'non_simulated',
              resolved_timezone: 'Asia/Kolkata',
              timezone_fallback_applied: false,
              intake_issued_count: 25,
              intake_completion_rate: { rate: 0.9, status: 'sufficient' },
              completed_activity_count: 18,
              total_queue_wait: {
                avg_seconds: 420,
                sample_count: 18,
                status: 'sufficient',
              },
              staffed_active_counters_now: 2,
              active_counters_now: 3,
            },
          ],
          total: 1,
        }),
      })
    )

    // Partner Reports Hindi assertions (desktop)
    await page.setViewportSize({ width: 1366, height: 900 })
    await page.goto('/partner/reports')
    await expect(page).toHaveTitle(/रिपोर्ट — पार्टनर पोर्टल/)
    await expect(page.locator('#heading-live-snapshot')).toContainText('लाइव क्षमता स्नैपशॉट')
    const reportsText = await page.locator('[data-testid="partner-reports-page"]').innerText()
    expect(reportsText).toContain('सक्रिय काउंटर')
    expect(reportsText).toContain('स्टाफ़युक्त सक्रिय')
    expect(reportsText).toContain('जारी टोकन समूह')
    expect(reportsText).toContain('सेवा पूर्णता गतिविधि')
    expect(reportsText).toContain('पूर्णता दर')
    expect(reportsText).toContain('औसत / माध्य प्रतीक्षा')
    expect(reportsText).not.toContain('Live Capacity Snapshot')
    expect(reportsText).not.toContain('Avg / median wait')
    expect(reportsText).not.toContain('Issued Token Cohort')
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'partner-reports-hi-1366.png'), fullPage: true })

    // Control Analytics Hindi assertions (desktop + mobile overflow)
    await page.goto('/control/analytics')
    await expect(page).toHaveTitle(/एनालिटिक्स — कंट्रोल सेंटर/)
    await expect(page.locator('#heading-nonsim-totals')).toContainText('गैर-सिमुलेटेड संचालन योग')
    await expect(page.locator('[data-testid="admin-analytics-facilities-table"]')).toContainText(
      'Pune Civic Center'
    )
    const analyticsText = await page.locator('[data-testid="control-analytics-page"]').innerText()
    expect(analyticsText).toContain('गैर-सिमुलेटेड संचालन योग')
    expect(analyticsText).toContain('जारी टोकन')
    expect(analyticsText).toContain('पूर्ण सेवाएँ')
    expect(analyticsText).toContain('औसत प्रतीक्षा')
    expect(analyticsText).toContain('स्टाफ़युक्त / सक्रिय')
    expect(analyticsText).toContain('केंद्र स्तर का एनालिटिक्स')
    expect(analyticsText).toContain('सभी स्रोत')
    expect(analyticsText).toContain('सक्रिय पार्टनर')
    expect(analyticsText).toContain('प्रकाशित')
    expect(analyticsText).not.toContain('Non-Simulated Operational Totals')
    expect(analyticsText).not.toContain('Facility-Level Analytics')
    expect(analyticsText).not.toContain('Avg Wait')
    expect(analyticsText).not.toContain('Staffed / Active')
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'control-analytics-hi-1366.png'), fullPage: true })

    // Responsive mobile overflow check on Control Analytics in Hindi
    await page.setViewportSize({ width: 390, height: 844 })
    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    )
    expect(mobileOverflow).toBeLessThanOrEqual(2)
  })
})
