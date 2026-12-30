import { expect, test, type Page } from '@playwright/test'

async function signInAs(page: Page, email: string, password: string) {
  await page.goto('/')
  await page.locator('#btn-open-citizen-access').click()
  await page.locator('#tab-login').click()
  await page.locator('#input-login-email').fill(email)
  await page.locator('#input-login-password').fill(password)
  await page.locator('#btn-submit-login').click()
}

test.describe('Sprint 1C.2 — Startup Control Center', () => {
  test('enforces fail-closed RBAC without leaking internal sidebar to non-admins', async ({
    page,
  }) => {
    // 1. Unauthenticated direct visit
    await page.goto('/control')
    await expect(page.getByText('Sign-in required')).toBeVisible()
    await expect(page.locator('#route-access-notice')).toBeVisible()
    await expect(page.getByRole('navigation', { name: 'Control Center navigation' })).toHaveCount(0)

    // 2. Citizen cannot enter Control Center
    await signInAs(page, 'citizen@queless.gov.in', 'queuelessbharat')
    await expect(page.locator('#auth-role-badge')).toHaveText('CITIZEN')
    await page.goto('/control/directory/facilities')
    await expect(page.getByText('Access restricted')).toBeVisible()
    await expect(page.locator('#route-access-notice')).toContainText(
      'Administrator credentials required'
    )
    await expect(page.getByRole('navigation', { name: 'Control Center navigation' })).toHaveCount(0)

    // 3. Operator cannot enter Control Center
    await page.goto('/')
    await page.locator('#btn-logout').click()
    await signInAs(page, 'operator@queless.gov.in', 'queuelessbharat')
    await expect(page.locator('#auth-role-badge')).toHaveText('OPERATOR')
    await page.goto('/control/directory/facilities')
    await expect(page.getByText('Access restricted')).toBeVisible()
    await expect(page.locator('#route-access-notice')).toContainText(
      'Administrator credentials required'
    )
    await expect(page.getByRole('navigation', { name: 'Control Center navigation' })).toHaveCount(0)
  })

  test('full facility lifecycle: create draft -> edit -> review -> publish -> service -> audit ledger', async ({
    page,
  }) => {
    const suffix = Date.now()
    const facName = `Nagpur Civic Test Desk ${suffix}`
    const updatedName = `${facName} Annex`
    const svcName = `Passport Verification ${suffix}`

    await signInAs(page, 'admin@queless.gov.in', 'queuelessbharat')
    await expect(page).toHaveURL(/\/control$/)
    await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Directory summary metrics' })).toBeVisible()

    // Navigate to Facilities -> Create
    await page
      .getByRole('navigation', { name: 'Control Center navigation' })
      .getByRole('link', { name: 'Facilities' })
      .click()
    await expect(page).toHaveURL(/\/control\/directory\/facilities$/)
    await page.getByRole('link', { name: /Create facility/i }).first().click()
    await expect(page).toHaveURL(/\/control\/directory\/facilities\/new$/)

    // Fill facility form
    await page.locator('#cf-name').fill(facName)
    await page.locator('#cf-address').fill('12 Civil Lines Road')
    await page.locator('#cf-city').fill('Nagpur')
    await page.locator('#cf-state').fill('Maharashtra')
    await page.locator('#cf-ownership').selectOption('government')
    await page.locator('#cf-source-title').fill('Official Civic Directory Notice')
    await page.locator('#cf-source-url').fill('https://example.org/civic-notice')
    await page.getByRole('button', { name: /Save as draft/i }).click()

    // Redirects to Facility Detail with draft confirmation banner
    await expect(page).toHaveURL(/\/control\/directory\/facilities\/[0-9a-f-]+$/)
    await expect(page.getByRole('heading', { name: facName })).toBeVisible()
    await expect(page.getByText(/Draft saved\./i)).toBeVisible()
    await expect(page.getByText(/Hidden from citizens/i)).toBeVisible()

    // Edit facility details + unsaved changes guard
    await page.getByRole('button', { name: /Edit details/i }).click()
    await page.locator('#ef-name').fill(updatedName)
    await page.getByRole('button', { name: /^Cancel$/ }).click()
    await expect(page.getByRole('heading', { name: /Discard unsaved changes\?/i })).toBeVisible()
    await page.getByRole('button', { name: /Keep editing/i }).click()
    await page.getByRole('button', { name: /Save changes/i }).click()
    await expect(page.getByRole('heading', { name: updatedName })).toBeVisible()

    // Add a service via Control Center Services route
    await page.getByRole('tab', { name: /Services/i }).click()
    await page.getByRole('link', { name: /Manage services/i }).click()
    await expect(page).toHaveURL(/\/control\/directory\/services\?facility=/)
    await page.getByRole('button', { name: /Add service/i }).first().click()
    await page.locator('#ns-name').fill(svcName)
    await page.locator('#ns-desc').fill('Document intake counter')
    await page.getByRole('button', { name: /Create draft service/i }).click()
    await expect(page.getByRole('table').getByText(svcName)).toBeVisible()

    // Review facility source in Verification Queue
    await page
      .getByRole('navigation', { name: 'Control Center navigation' })
      .getByRole('link', { name: /Verification Queue/i })
      .click()
    await expect(page).toHaveURL(/\/control\/directory\/reviews/)
    await page.getByRole('button', { name: new RegExp(updatedName) }).first().click()
    await expect(page).toHaveURL(/\/control\/directory\/reviews\?facility=/)
    await expect(page.getByRole('heading', { name: updatedName })).toBeVisible()
    await page.locator('#rv-decision').selectOption('verified')
    await expect(page.locator('#rv-decision')).toHaveValue('verified')
    await page.locator('#rv-note').fill('Verified official source URL during E2E test')
    await page.getByRole('button', { name: /Record review decision/i }).click()
    await expect(page.getByTestId('review-confirm-dialog')).toBeVisible()
    await page.getByTestId('btn-confirm-review-submit').click()
    await expect(page.getByText(/Recorded review \(Verified\)/i)).toBeVisible()

    // Publish facility via Publication screen
    await page
      .getByRole('navigation', { name: 'Control Center navigation' })
      .getByRole('link', { name: 'Publication' })
      .click()
    await expect(page).toHaveURL(/\/control\/directory\/publication$/)
    await page.locator('#pub-search-input').fill(updatedName)
    const row = page.locator('tr', { hasText: updatedName })
    await expect(row).toBeVisible()
    await row.getByRole('button', { name: /Publish|Manage/i }).click()
    await page.locator('#pub-target-select').selectOption('published')
    await page.locator('#pub-note-input').fill('Published informational listing via E2E')
    await page.getByRole('button', { name: /Confirm update/i }).click()
    await expect(row.getByText('Published')).toBeVisible()
    await expect(row.getByText('Unpartnered')).toBeVisible()

    // Audit Logs show immutable records & drawer opens cleanly
    await page
      .getByRole('navigation', { name: 'Control Center navigation' })
      .getByRole('link', { name: 'Audit Logs' })
      .click()
    await expect(page).toHaveURL(/\/control\/audit-logs$/)
    await expect(page.locator('table tbody tr').first()).toBeVisible()
    await page.locator('table tbody tr').first().getByRole('button', { name: 'Inspect' }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)

    // System Health renders honest backend data without fake metrics
    await page
      .getByRole('navigation', { name: 'Control Center navigation' })
      .getByRole('link', { name: 'System Health' })
      .click()
    await expect(page).toHaveURL(/\/control\/system-health$/)
    await expect(page.getByText('Healthy', { exact: true })).toBeVisible()
    await expect(page.getByText('Connected').first()).toBeVisible()
    await expect(page.getByText('Not Configured Yet').first()).toBeVisible()
  })

  test('renders error state honestly when summary endpoint fails', async ({ page }) => {
    await signInAs(page, 'admin@queless.gov.in', 'queuelessbharat')
    await expect(page).toHaveURL(/\/control$/)

    await page.route('**/api/v1/admin/directory/summary*', async (route) => {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ detail: 'Simulated summary outage' }),
      })
    })

    await page.reload()
    await expect(page.getByText('Summary metrics unavailable')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Retry' }).first()).toBeVisible()
  })

  test('supports dark mode, sidebar collapse, and zero horizontal overflow from 320px to 1440px', async ({
    page,
  }) => {
    await signInAs(page, 'admin@queless.gov.in', 'queuelessbharat')
    await expect(page).toHaveURL(/\/control$/)

    // Collapse desktop sidebar and expand back
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.locator('#btn-control-collapse').click()
    await expect(page.locator('#btn-control-collapse')).toHaveAttribute(
      'aria-label',
      'Expand sidebar'
    )
    await page.locator('#btn-control-collapse').click()

    // Toggle dark mode
    await page.locator('#btn-theme-toggle').click()
    const isDark = await page.evaluate(() => document.documentElement.classList.contains('dark'))
    expect(isDark).toBe(true)

    const viewports = [
      { width: 320, height: 640 },
      { width: 375, height: 812 },
      { width: 768, height: 1024 },
      { width: 1024, height: 768 },
      { width: 1280, height: 800 },
      { width: 1440, height: 900 },
    ]
    for (const vp of viewports) {
      await page.setViewportSize(vp)
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      )
      expect(overflow, `Overflow on /control at ${vp.width}px`).toBeLessThanOrEqual(1)
    }

    // Mobile drawer opens and navigates to Facilities cleanly
    await page.setViewportSize({ width: 375, height: 812 })
    await page.locator('#btn-control-mobile-menu').click()
    await page
      .getByRole('navigation', { name: 'Control Center navigation' })
      .getByRole('link', { name: 'Facilities' })
      .click()
    await expect(page).toHaveURL(/\/control\/directory\/facilities$/)
    const facOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    )
    expect(facOverflow, 'Overflow on /control/directory/facilities at 375px').toBeLessThanOrEqual(1)

    // Restore light mode
    await page.locator('#btn-theme-toggle').click()
  })

  test('isolates simulated records from operational workload and labels simulated audit events and health scope honestly', async ({
    page,
  }) => {
    const requestedIncludeSimFlags: Array<string | null> = []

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
          simulated_facilities: 2,
          pending_staff_approvals: 0,
          public_city_allowlist_active: false,
        }),
      })
    })
    await page.route('**/api/v1/admin/directory/facilities*', async (route) => {
      const url = new URL(route.request().url())
      const incSim = url.searchParams.get('include_simulated')
      requestedIncludeSimFlags.push(incSim)
      if (incSim === 'true') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            items: [
              {
                id: '99999999-9999-9999-9999-999999999991',
                slug: 'demo-sim-clinic',
                name: 'Demo Simulated Clinic',
                category: 'hospital',
                address: '1 Demo Rd',
                city: 'DemoCity',
                city_code: 'democity',
                state: 'DemoState',
                state_code: 'demostate',
                timezone: 'Asia/Kolkata',
                latitude: null,
                longitude: null,
                status: 'active',
                ownership_type: 'government',
                verification_status: 'unverified',
                partnership_status: 'unpartnered',
                publication_status: 'draft',
                data_provenance: 'simulated',
                source_title: null,
                source_url: null,
                last_verified_at: null,
                verified_by_user_id: null,
                website_url: null,
                contact_phone: null,
                contact_email: null,
                is_archived: false,
                services_count: 0,
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
              },
            ],
            total: 1,
            limit: 100,
            offset: 0,
          }),
        })
        return
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [], total: 0, limit: 5, offset: 0 }),
      })
    })
    await page.route('**/api/v1/admin/directory/audit-logs*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: [
            {
              id: '88888888-8888-8888-8888-888888888881',
              actor_user_id: '00000000-0000-0000-0000-000000000001',
              entity_type: 'facility',
              entity_id: '99999999-9999-9999-9999-999999999991',
              action: 'facility.created',
              changes: { data_provenance: 'simulated' },
              note: 'Seeded simulated fixture',
              data_provenance: 'simulated',
              is_simulated: true,
              created_at: new Date().toISOString(),
            },
          ],
          total: 1,
          limit: 5,
          offset: 0,
        }),
      })
    })

    await signInAs(page, 'admin@queless.gov.in', 'queuelessbharat')
    await expect(page).toHaveURL(/\/control$/)

    // Wait for Operational Overview data to load, then assert include_simulated=false
    await expect(page.getByText('Review queue is clear')).toBeVisible()
    expect(requestedIncludeSimFlags.length).toBeGreaterThan(0)
    expect(requestedIncludeSimFlags.every((v) => v === 'false')).toBe(true)
    await expect(page.getByText('Demo Simulated Clinic')).toHaveCount(0)

    // Simulated audit event clearly labeled in Recent Activity
    await expect(page.getByText('Simulated (dev)')).toBeVisible()

    // Health semantics stay strictly scoped to API & database
    await expect(page.getByText('API & database', { exact: true })).toBeVisible()
    await expect(page.getByText(/Valkey & infra not checked/i)).toBeVisible()
    await expect(page.getByText('Not checked', { exact: true })).toBeVisible()

    // Dev-only link opens isolated simulated workflow inside Verification Queue
    await page.getByRole('link', { name: /Inspect simulated \(2, dev\)/i }).click()
    await expect(page).toHaveURL(/\/control\/directory\/reviews\?scope=simulated$/)
    await expect(page.getByText(/Development-only preview/i)).toBeVisible()
    await expect(page.getByText('Demo Simulated Clinic').first()).toBeVisible()
    await expect(page.locator('#rv-decision option[value="verified"]')).toBeDisabled()
  })
})
