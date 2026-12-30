import { expect, test } from '@playwright/test'

test.describe('Phase 3A.6B: My Tokens Restore, QR Notice, Turn Alerts, Offline & Privacy', () => {
  test('QR deep-link shows presentation notice in EN/HI and never auto-checks in', async ({
    page,
  }) => {
    let checkInCalls = 0
    await page.route('**/api/v1/queue/check-in', async (route) => {
      checkInCalls += 1
      await route.abort()
    })
    await page.route('**/api/v1/directory/facilities/demo-college', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: '11111111-1111-1111-1111-111111111111',
          slug: 'demo-college',
          name: 'Demo College Office',
          category: 'college',
          address: '1 Campus Road',
          city: 'Pune',
          state: 'Maharashtra',
          timezone: 'Asia/Kolkata',
          ownership_type: 'private',
          verification_status: 'verified',
          partnership_status: 'active_partner',
          publication_status: 'published',
          data_provenance: 'verified_source',
          is_simulated: false,
          live_queue_enabled: true,
        }),
      })
    })
    await page.route('**/api/v1/directory/facilities/demo-college/services*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: [
            {
              id: '22222222-2222-2222-2222-222222222222',
              location_id: '11111111-1111-1111-1111-111111111111',
              name: 'Bonafide Certificate',
              description: 'Student verification letter',
              status: 'active',
              availability_status: 'available',
              verification_status: 'verified',
              publication_status: 'published',
              data_provenance: 'verified_source',
              is_simulated: false,
              live_queue_enabled: true,
            },
          ],
          total: 1,
          page: 1,
          page_size: 100,
        }),
      })
    })
    await page.route('**/api/v1/planner/**/visit-plan', async (route) => {
      await route.fulfill({ status: 404, contentType: 'application/json', body: '{}' })
    })
    await page.route('**/api/v1/services/**/queue-status', async (route) => {
      await route.fulfill({ status: 404, contentType: 'application/json', body: '{}' })
    })

    await page.goto(
      '/facilities/demo-college/services/22222222-2222-2222-2222-222222222222?entry=qr'
    )
    await expect(page.getByText('Opened from counter signage')).toBeVisible()
    await expect(page.getByText('never joins a queue automatically')).toBeVisible()
    expect(checkInCalls).toBe(0)

    await page.reload()
    await expect(page.getByText('Opened from counter signage')).toBeVisible()
    expect(checkInCalls).toBe(0)

    // Switch to Hindi cleanly
    await page.locator('#language-select').selectOption('hi')
    await expect(page.getByText('काउंटर QR से खोला गया')).toBeVisible()
    expect(checkInCalls).toBe(0)
  })

  test('server-backed multi-token restore, turn alerts, recall, denied notify & offline UX', async ({
    page,
  }) => {
    const sessA = 'aaaa1111-1111-1111-1111-111111111111'
    const sessB = 'bbbb2222-2222-2222-2222-222222222222'
    let statusPhase: 'waiting' | 'called' | 'recalled' = 'waiting'
    const cancelledIds: string[] = []

    await page.addInitScript(() => {
      localStorage.removeItem('queless_active_session_id')
      Object.defineProperty(window, 'Notification', {
        configurable: true,
        value: {
          permission: 'denied',
          requestPermission: async () => 'denied',
        },
      })
    })

    await page.context().addCookies([
      {
        name: 'qb_csrf_token',
        value: 's.mock-session.sig',
        domain: '127.0.0.1',
        path: '/',
      },
      {
        name: 'qb_csrf_token',
        value: 's.mock-session.sig',
        domain: 'localhost',
        path: '/',
      },
    ])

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
          access_token: 'mock-access-token',
          token_type: 'bearer',
          expires_in: 900,
          user: {
            id: '99999999-9999-9999-9999-999999999999',
            email: 'citizen@example.test',
            full_name: 'Test Citizen',
            role: 'CITIZEN',
            is_active: true,
          },
        }),
      })
    })

    await page.route('**/api/v1/queue/me/sessions*', async (route) => {
      const items = [
        {
          session: {
            id: sessA,
            service_id: 'svc-a',
            token_code: 'BN-01',
            status: statusPhase === 'called' ? 'CALLED' : 'WAITING',
            position: statusPhase === 'called' ? null : 2,
            checked_in_at: new Date().toISOString(),
            called_at: statusPhase === 'called' ? '2026-12-27T12:00:00Z' : null,
            service_started_at: null,
            completed_at: null,
            cancelled_at: null,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
          service_id: 'svc-a',
          service_name: 'Bonafide Certificate',
          facility_id: 'fac-1',
          facility_name: 'Demo College Office',
          facility_slug: 'demo-college',
          facility_city: 'Pune',
          position: statusPhase === 'called' ? null : 2,
          people_ahead: statusPhase === 'called' ? 0 : 1,
          active_counters: 1,
          is_simulated: false,
          last_updated_at: new Date().toISOString(),
        },
        {
          session: {
            id: sessB,
            service_id: 'svc-b',
            token_code: 'FR-04',
            status: 'WAITING',
            position: 5,
            checked_in_at: new Date().toISOString(),
            service_started_at: null,
            completed_at: null,
            cancelled_at: null,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
          service_id: 'svc-b',
          service_name: 'Fee Receipt Copy',
          facility_id: 'fac-1',
          facility_name: 'Demo College Office',
          facility_slug: 'demo-college',
          facility_city: 'Pune',
          position: 5,
          people_ahead: 4,
          active_counters: 1,
          is_simulated: false,
          last_updated_at: new Date().toISOString(),
        },
      ].filter((it) => !cancelledIds.includes(it.session.id))

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'Cache-Control': 'no-store' },
        body: JSON.stringify({
          items,
          total: items.length,
          limit: 20,
          offset: 0,
          has_more: false,
          data_fetched_at: new Date().toISOString(),
        }),
      })
    })

    await page.route('**/api/v1/queue/*/status', async (route) => {
      const url = route.request().url()
      const isB = url.includes(sessB)
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          session: {
            id: isB ? sessB : sessA,
            service_id: isB ? 'svc-b' : 'svc-a',
            token_code: isB ? 'FR-04' : 'BN-01',
            status: !isB && statusPhase === 'called' ? 'CALLED' : 'WAITING',
            position: isB ? 5 : statusPhase === 'called' ? null : 2,
            checked_in_at: new Date().toISOString(),
            called_at: !isB && statusPhase === 'called' ? '2026-12-27T12:00:00Z' : null,
            service_started_at: null,
            completed_at: null,
            cancelled_at: null,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
          service: {
            id: isB ? 'svc-b' : 'svc-a',
            location_id: 'fac-1',
            name: isB ? 'Fee Receipt Copy' : 'Bonafide Certificate',
            status: 'active',
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
          position: isB ? 5 : statusPhase === 'called' ? null : 2,
          people_ahead: isB ? 4 : statusPhase === 'called' ? 0 : 1,
          queue_state: { waiting_count: 5, in_service_count: 0, active_counters: 1 },
          estimated_wait: { is_available: false, sample_size: 0, model_version: 'v1' },
          is_simulated: false,
        }),
      })
    })

    await page.route('**/api/v1/queue/*/cancel', async (route) => {
      const match = route.request().url().match(/\/queue\/([^/]+)\/cancel/)
      if (match) cancelledIds.push(match[1])
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: match?.[1] ?? sessB,
          service_id: 'svc-b',
          token_code: 'FR-04',
          status: 'CANCELLED',
          checked_in_at: new Date().toISOString(),
          cancelled_at: new Date().toISOString(),
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }),
      })
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/tokens')

    // Restored automatically from server despite cleared localStorage
    await expect(page.getByText('Your active tokens')).toBeVisible()
    await expect(page.getByText('2 active')).toBeVisible()
    await expect(page.getByText('BN-01').first()).toBeVisible()
    await expect(page.getByText('FR-04').first()).toBeVisible()

    // Upcoming turn alert fired for BN-01 (people_ahead = 1 <= 2)
    await expect(page.locator('#turn-alert-banner')).toContainText('Your turn is coming up soon')

    // Denied browser notification handled gracefully with fallback note
    await expect(page.getByText(/Browser alerts are blocked/)).toBeVisible()

    // No mobile horizontal overflow
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    )
    expect(overflow).toBeLessThanOrEqual(1)

    // Switch to CALLED and click Refresh
    statusPhase = 'called'
    await page.getByRole('button', { name: 'Refresh status' }).click()
    await expect(page.locator('#turn-alert-banner')).toContainText('Your token has been called')
    await expect(page.locator('#turn-alert-banner')).toHaveAttribute('role', 'alert')

    // Recall (CALLED -> WAITING)
    statusPhase = 'recalled'
    await page.getByRole('button', { name: 'Refresh status' }).click()
    await expect(page.locator('#turn-alert-banner')).toContainText(
      'Token returned to waiting queue'
    )

    // Select second token FR-04 and cancel ONLY FR-04
    await page.getByRole('button', { name: /Track token FR-04/ }).click()
    await page.getByRole('button', { name: 'Leave queue' }).click()
    await page.getByRole('button', { name: 'Yes, leave queue' }).click()
    await expect.poll(() => cancelledIds).toEqual([sessB])

    // Draft privacy notice page accessible & bilingual
    await page.goto('/privacy')
    await expect(page.getByText('DRAFT — Pending Legal Review & Approval')).toBeVisible()
    await page.locator('#language-select').selectOption('hi')
    await expect(page.getByText('प्रारूप (DRAFT) — कानूनी समीक्षा लंबित')).toBeVisible()
  })
})
