import { expect, test } from '@playwright/test'

test.describe('QueuelessBharat — City Fallback & Empty State Handling', () => {
  test('Test 1: Public Civic Explorer falls back to 20 demo cities when backend returns empty city list []', async ({
    page,
  }) => {
    // Intercept backend city list to return an empty array
    await page.route('**/api/v1/locations/cities', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([]),
      })
    })

    await page.goto('/simulation')

    // Step 1: City dropdown in IndiaDemoExplorer must fall back to the 20 demo cities
    const citySelect = page.locator('#city-select')
    await expect(citySelect).toBeVisible()

    const options = citySelect.locator('option')
    await expect(options).toHaveCount(20)

    // Verify key showcase cities are available in fallback
    await expect(citySelect.locator('option[value="Pune"]')).toBeAttached()
    await expect(citySelect.locator('option[value="Patna"]')).toBeAttached()
    await expect(citySelect.locator('option[value="Delhi"]')).toBeAttached()
  })

  test('Test 2: Public Civic Explorer merges backend registered cities when available', async ({
    page,
  }) => {
    // Intercept backend city list with specific registered cities
    await page.route('**/api/v1/locations/cities', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(['Patna', 'Lucknow']),
      })
    })

    await page.goto('/simulation')

    const citySelect = page.locator('#city-select')
    await expect(citySelect).toBeVisible()

    // Explorer incorporates the registered cities into its catalog
    await expect(citySelect.locator('option[value="Patna"]')).toBeAttached()
    await expect(citySelect.locator('option[value="Lucknow"]')).toBeAttached()
  })

  test('Test 3: Control Center truthfully displays 0 real directory counts when summary and cities are empty', async ({
    page,
    baseURL,
  }) => {
    await page.route('**/api/v1/locations/cities', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([]),
      })
    })
    await page.route('**/api/v1/admin/directory/summary*', async (route) => {
      await route.fulfill({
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
    })
    await page.route('**/api/v1/admin/directory/facilities*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [], total: 0, limit: 20, offset: 0 }),
      })
    })
    await page.route('**/api/v1/admin/directory/audit-logs*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [], total: 0, limit: 5, offset: 0 }),
      })
    })

    const mockAdmin = {
      id: '00000000-0000-0000-0000-000000000001',
      email: 'admin@queless.gov.in',
      full_name: 'Lead Admin Officer',
      role: 'ADMIN',
      is_active: true,
    }

    await page.route('**/api/v1/auth/csrf', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ csrf_token: 'mock-csrf-token' }),
      })
    })
    await page.route('**/api/v1/auth/refresh', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          access_token: 'mock_admin_token',
          token_type: 'bearer',
          expires_in: 900,
          user: mockAdmin,
        }),
      })
    })
    await page.route('**/api/v1/auth/me', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(mockAdmin),
      })
    })

    await page.context().addCookies([
      {
        name: 'qb_csrf_token',
        value: 's.mock-session.mock-token',
        url: baseURL || 'http://127.0.0.1:5173',
      },
    ])
    await page.goto('/')
    expect(await page.evaluate(() => localStorage.getItem('queless_access_token'))).toBeNull()

    await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible()
    const kpiStrip = page.getByRole('region', { name: 'Directory summary metrics' })
    await expect(kpiStrip).toBeVisible()
    await expect(kpiStrip).toContainText('0 publicly visible')
    await expect(kpiStrip).not.toContainText('20')
    await expect(page.getByText('Review queue is clear')).toBeVisible()
  })

  test('Test 4: Control Center displays exact aggregate facility metrics from backend summary', async ({
    page,
    baseURL,
  }) => {
    await page.route('**/api/v1/locations/cities', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(['Pune', 'Patna']),
      })
    })
    await page.route('**/api/v1/admin/directory/summary*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          total_facilities: 2,
          published_facilities: 2,
          publicly_visible_facilities: 2,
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
    })
    await page.route('**/api/v1/admin/directory/facilities*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [], total: 2, limit: 20, offset: 0 }),
      })
    })
    await page.route('**/api/v1/admin/directory/audit-logs*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [], total: 0, limit: 5, offset: 0 }),
      })
    })

    const mockAdmin = {
      id: '00000000-0000-0000-0000-000000000001',
      email: 'admin@queless.gov.in',
      full_name: 'Lead Admin Officer',
      role: 'ADMIN',
      is_active: true,
    }

    await page.route('**/api/v1/auth/csrf', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ csrf_token: 'mock-csrf-token' }),
      })
    })
    await page.route('**/api/v1/auth/refresh', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          access_token: 'mock_admin_token',
          token_type: 'bearer',
          expires_in: 900,
          user: mockAdmin,
        }),
      })
    })
    await page.route('**/api/v1/auth/me', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(mockAdmin),
      })
    })

    await page.context().addCookies([
      {
        name: 'qb_csrf_token',
        value: 's.mock-session.mock-token',
        url: baseURL || 'http://127.0.0.1:5173',
      },
    ])
    await page.goto('/')
    expect(await page.evaluate(() => localStorage.getItem('queless_access_token'))).toBeNull()

    const kpiStrip = page.getByRole('region', { name: 'Directory summary metrics' })
    await expect(kpiStrip).toBeVisible()
    await expect(kpiStrip).toContainText('2 publicly visible')
  })
})
