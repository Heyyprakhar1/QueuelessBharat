import { expect, test } from '@playwright/test'

const MOCK_FACILITY_1 = {
  id: '11111111-1111-1111-1111-111111111111',
  slug: 'civic-test-center',
  name: 'Civic Test Service Center',
  category: 'government_office',
  address: '100 Main Road',
  city: 'TestCity',
  city_code: 'testcity',
  state: 'TestState',
  state_code: 'teststate',
  timezone: 'Asia/Kolkata',
  latitude: 21.1458,
  longitude: 79.0882,
  status: 'active',
  ownership_type: 'government',
  verification_status: 'verified',
  partnership_status: 'unpartnered',
  data_provenance: 'verified_source',
  is_simulated: false,
  is_verified_partner: false,
  live_queue_enabled: false,
  source_title: 'Official Municipal Notice',
  source_url: 'https://example.org/notice',
  last_verified_at: '2026-12-01T10:00:00Z',
  website_url: 'https://example.org',
  contact_phone: null,
  contact_email: null,
  services_count: 1,
  created_at: '2026-12-01T10:00:00Z',
  updated_at: '2026-12-01T10:00:00Z',
}

const MOCK_SERVICE_1 = {
  id: '22222222-2222-2222-2222-222222222222',
  location_id: MOCK_FACILITY_1.id,
  name: 'Certificate Renewal Desk',
  description: 'Standard renewal submission counter.',
  status: 'active',
  availability_status: 'available',
  verification_status: 'verified',
  data_provenance: 'verified_source',
  is_simulated: false,
  live_queue_enabled: false,
  source_title: 'Official Municipal Notice',
  source_url: 'https://example.org/notice',
  last_verified_at: '2026-12-01T10:00:00Z',
  created_at: '2026-12-01T10:00:00Z',
  updated_at: '2026-12-01T10:00:00Z',
}

test.describe('Sprint 1B.2 — Hybrid Civic Path + Refined Wayfinder Citizen UX', () => {
  test('homepage search, category navigation, and empty directory honesty', async ({ page }) => {
    await page.route('**/api/v1/directory/cities**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
    )
    await page.route('**/api/v1/directory/facilities**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [], total: 0, limit: 20, offset: 0 }),
      })
    )

    await page.goto('/')
    await expect(page.getByRole('heading', { name: /Arrive prepared/i })).toBeVisible()
    // No internal PM phrase or technical jargon
    const body = await page.locator('body').innerText()
    expect(body.toLowerCase()).not.toContain('pilot city undecided')
    expect(body.toLowerCase()).not.toContain('vite_google_client_id')

    // Search navigates cleanly to /discover with URL query param
    await page.locator('#home-search-input').fill('licence')
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await expect(page).toHaveURL(/\/discover\?q=licence/)
    await expect(page.getByText(/No matching facilities found/i)).toBeVisible()

    // Clear filters shows honest empty directory (no fabricated placeholder offices!)
    await page.getByRole('button', { name: /Clear filters/i }).first().click()
    await expect(page.getByRole('heading', { name: /No centers published here yet/i })).toBeVisible()

    // Category card from homepage routes to filtered /discover
    await page.goto('/')
    await page.getByRole('link', { name: /Transport \/ RTO/i }).click()
    await expect(page).toHaveURL(/\/discover\?category=rto/)
  })

  test('directory filtering, pagination, context preservation, and direct reload', async ({
    page,
  }) => {
    await page.route('**/api/v1/directory/cities**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            city: 'TestCity',
            city_code: 'testcity',
            state: 'TestState',
            state_code: 'teststate',
            facility_count: 1,
          },
        ]),
      })
    )
    await page.route('**/api/v1/directory/facilities?*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [MOCK_FACILITY_1], total: 25, limit: 20, offset: 0 }),
      })
    )
    await page.route(`**/api/v1/directory/facilities/${MOCK_FACILITY_1.slug}`, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(MOCK_FACILITY_1),
      })
    )
    await page.route(`**/api/v1/directory/facilities/${MOCK_FACILITY_1.slug}/services*`, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [MOCK_SERVICE_1], total: 1, limit: 50, offset: 0 }),
      })
    )
    await page.route(`**/api/v1/services/${MOCK_SERVICE_1.id}/visit-plan`, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          service_id: MOCK_SERVICE_1.id,
          service_name: MOCK_SERVICE_1.name,
          location_name: MOCK_FACILITY_1.name,
          city: MOCK_FACILITY_1.city,
          is_simulated: false,
          arrival_window: {
            is_recommended: false,
            assumptions: [],
            disclaimer: 'Not available',
          },
          document_checklist: {
            service_id: MOCK_SERVICE_1.id,
            service_name: MOCK_SERVICE_1.name,
            has_verified_checklist: false,
            disclaimer: 'Confirm with center before travel.',
            items: [
              {
                id: 'doc-1',
                name: 'Application Form',
                description: 'Bring filled copy',
                requirement_type: 'ORIGINAL_ONLY',
                is_mandatory: true,
              },
            ],
          },
        }),
      })
    )

    await page.goto('/discover?city=testcity&ownership=government')
    await expect(page.getByText('Civic Test Service Center')).toBeVisible()
    await expect(page.getByText(/Live waiting time unavailable/i)).toBeVisible()
    await expect(page.getByText('Showing 1–1 of 25')).toBeVisible()

    // Navigate to facility detail and verify separation of verification vs partnership
    await page.getByRole('link', { name: /Civic Test Service Center/i }).click()
    await expect(page).toHaveURL(/\/facilities\/civic-test-center/)
    await expect(page.getByRole('heading', { name: 'Civic Test Service Center' })).toBeVisible()
    await expect(page.getByRole('button', { name: /Online tokens unavailable/i })).toBeDisabled()
    await expect(page.getByText('Not provided yet').first()).toBeVisible()

    // Direct reload preserves facility detail
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Civic Test Service Center' })).toBeVisible()

    // Open service detail and test local-only checklist
    await page.getByRole('link', { name: /Certificate Renewal Desk/i }).click()
    await expect(page).toHaveURL(
      new RegExp(`/facilities/civic-test-center/services/${MOCK_SERVICE_1.id}`)
    )
    const cb = page.getByRole('checkbox')
    await expect(cb).not.toBeChecked()
    await cb.check()
    await expect(page.getByText('1 of 1 ready')).toBeVisible()
    await expect(page.getByRole('button', { name: /Online check-in unavailable/i })).toBeDisabled()

    // Direct reload preserves service detail AND local checklist state
    await page.reload()
    await expect(page.getByRole('checkbox')).toBeChecked()

    // Invalid facility/service mismatch shows clean Not Found
    await page.goto('/facilities/civic-test-center/services/99999999-9999-9999-9999-999999999999')
    await expect(
      page.getByRole('heading', { name: /Service not found at this facility/i })
    ).toBeVisible()
  })

  test('API failure, rate limit (429), and retry recovery', async ({ page }) => {
    let allowSuccess = false
    await page.route('**/api/v1/directory/cities**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
    )
    await page.route('**/api/v1/directory/facilities**', (route) => {
      if (!allowSuccess) {
        return route.fulfill({
          status: 429,
          contentType: 'application/json',
          body: JSON.stringify({ detail: 'Rate limit exceeded' }),
        })
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [MOCK_FACILITY_1], total: 1, limit: 20, offset: 0 }),
      })
    })

    await page.goto('/discover')
    await expect(page.getByRole('alert')).toContainText(/Too many requests/i)
    allowSuccess = true
    await page.getByRole('button', { name: /Try again/i }).click()
    await expect(page.getByText('Civic Test Service Center')).toBeVisible()
  })

  test('help guide, auth disclosure, dark theme, and EN/HI localization', async ({ page }) => {
    await page.goto('/help')
    await expect(page.getByRole('heading', { name: /Help & Citizen Guide/i })).toBeVisible()
    await expect(page.getByText(/How do I find a service\?/i)).toBeVisible()

    // Confirm exactly English and Hindi are offered
    const optionValues = await page
      .locator('#language-select option')
      .evaluateAll((opts) => opts.map((o) => (o as HTMLOptionElement).value))
    expect(optionValues).toEqual(['en', 'hi'])

    // Switch to Hindi via in-app selector
    await page.locator('#language-select').selectOption('hi')
    await expect(page.getByRole('heading', { name: /सहायता और नागरिक मार्गदर्शिका/i })).toBeVisible()

    // Back to EN + Auth page honest disclosure
    await page.locator('#language-select').selectOption('en')
    await page.goto('/auth')
    await expect(page.getByRole('heading', { name: /Sign in to QueuelessBharat/i })).toBeVisible()
    await expect(page.getByText(/does not confirm email ownership/i)).toBeVisible()
    await expect(page.getByText(/Neither Google nor email sign-in verifies citizenship/i)).toBeVisible()

    // Dark mode toggle persists visibly
    await page.locator('#btn-theme-toggle').click()
    const isDark = await page.evaluate(() => document.documentElement.classList.contains('dark'))
    expect(isDark).toBe(true)
    await page.locator('#btn-theme-toggle').click()
  })

  test('responsive zero-overflow across 320, 375, 390, 768, 1280, and 1440px', async ({ page }) => {
    await page.route('**/api/v1/directory/cities**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
    )
    await page.route('**/api/v1/directory/facilities**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [], total: 0, limit: 20, offset: 0 }),
      })
    )

    for (const width of [320, 375, 390, 768, 1280, 1440]) {
      await page.setViewportSize({ width, height: 860 })
      for (const route of ['/', '/discover', '/tokens', '/help', '/auth']) {
        await page.goto(route)
        await page.waitForTimeout(120)
        const overflow = await page.evaluate(() => ({
          sw: document.documentElement.scrollWidth,
          cw: document.documentElement.clientWidth,
        }))
        expect(overflow.sw, `Overflow at ${width}px on ${route}`).toBeLessThanOrEqual(
          overflow.cw + 1
        )
      }
      if (width < 768) {
        await page.goto('/')
        await expect(
          page.getByRole('navigation', { name: /Mobile navigation/i })
        ).toBeVisible()
      }
    }
  })

  test('header has zero nested interactive controls and auth modal traps & returns focus', async ({
    page,
  }) => {
    await page.goto('/')
    const nested = await page.evaluate(() => {
      const header = document.querySelector('header')
      if (!header) return 0
      return Array.from(header.querySelectorAll('a[href], button')).filter((el) =>
        Boolean(el.parentElement?.closest('a[href], button'))
      ).length
    })
    expect(nested).toBe(0)

    const trigger = page.locator('#btn-open-citizen-access')
    await trigger.focus()
    await trigger.click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toBeHidden()
    await expect(trigger).toBeFocused()
  })
})
