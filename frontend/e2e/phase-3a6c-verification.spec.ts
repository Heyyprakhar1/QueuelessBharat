import { expect, test } from '@playwright/test'

function buildMockSessionItem(idx: number, tokenCode: string, status = 'WAITING', peopleAhead = 4) {
  const id = `00000000-0000-4000-8000-${String(idx).padStart(12, '0')}`
  const now = new Date().toISOString()
  return {
    session: {
      id,
      service_id: `11111111-1111-4000-8000-${String(idx).padStart(12, '0')}`,
      token_code: tokenCode,
      status,
      position: status === 'WAITING' ? peopleAhead + 1 : null,
      checked_in_at: now,
      called_at: status === 'CALLED' ? now : null,
      service_started_at: null,
      completed_at: null,
      cancelled_at: null,
      created_at: now,
      updated_at: now,
    },
    service_id: `11111111-1111-4000-8000-${String(idx).padStart(12, '0')}`,
    service_name: `Civic Service ${idx}`,
    facility_id: '22222222-2222-4000-8000-000000000001',
    facility_name: 'Test Municipal Office',
    facility_slug: 'test-municipal-office',
    facility_city: 'Pune',
    position: status === 'WAITING' ? peopleAhead + 1 : null,
    people_ahead: peopleAhead,
    active_counters: 1,
    is_simulated: false,
    last_updated_at: now,
  }
}

test.describe('Phase 3A.6C: Pagination, Token Switch Isolation & Mobile Header Polish', () => {
  test('My Tokens loads >20 active sessions via Load more and isolates token switch state', async ({
    page,
  }) => {
    const allItems = Array.from({ length: 23 }, (_, i) =>
      buildMockSessionItem(i + 1, `TK-${String(i + 1).padStart(2, '0')}`, 'WAITING', i === 0 ? 1 : 6)
    )
    const firstId = allItems[0].session.id
    const secondId = allItems[1].session.id
    let delaySecondResolve: (() => void) | null = null

    await page.addInitScript(() => {
      localStorage.removeItem('queless_active_session_id')
    })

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

    await page.route('**/api/v1/auth/refresh', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          access_token: 'mock-token',
          token_type: 'bearer',
          expires_in: 900,
          user: {
            id: '99999999-9999-4000-8000-000000000001',
            email: 'citizen3a6c@example.test',
            full_name: 'Pagination Citizen',
            role: 'CITIZEN',
            is_active: true,
          },
        }),
      })
    )

    await page.route('**/api/v1/queue/me/sessions*', async (route) => {
      const url = new URL(route.request().url())
      const offset = Number(url.searchParams.get('offset') ?? '0')
      const limit = Number(url.searchParams.get('limit') ?? '20')
      const slice = allItems.slice(offset, offset + limit)
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'Cache-Control': 'no-store' },
        body: JSON.stringify({
          items: slice,
          total: allItems.length,
          limit,
          offset,
          has_more: offset + slice.length < allItems.length,
          data_fetched_at: new Date().toISOString(),
        }),
      })
    })

    await page.route('**/api/v1/queue/*/status', async (route) => {
      const url = route.request().url()
      const matched = allItems.find((it) => url.includes(it.session.id)) ?? allItems[0]
      if (matched.session.id === secondId) {
        await new Promise<void>((resolve) => {
          delaySecondResolve = resolve
        })
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          session: matched.session,
          service: {
            id: matched.service_id,
            location_id: matched.facility_id,
            name: matched.service_name,
            status: 'active',
            created_at: matched.session.created_at,
            updated_at: matched.session.updated_at,
          },
          position: matched.position,
          people_ahead: matched.people_ahead,
          queue_state: { waiting_count: 10, in_service_count: 0, active_counters: 1 },
          estimated_wait: { is_available: false, sample_size: 0, model_version: 'v1' },
          is_simulated: false,
        }),
      })
    })

    await page.goto('/tokens')
    await expect(page.getByText('23 active', { exact: true })).toBeVisible()
    await expect(page.getByText('Showing the first 20 of 23 active tokens.')).toBeVisible()
    await expect(page.locator('#turn-alert-banner')).toContainText('TK-01')

    // Load remaining 3 active sessions beyond the first 20
    await page.locator('#btn-load-more-tokens').click()
    await expect(page.getByRole('button', { name: /Track token TK-23/ })).toBeVisible()
    await expect(page.locator('#btn-load-more-tokens')).toHaveCount(0)

    // Switch from TK-01 to TK-02 while TK-02 status is delayed:
    // TK-01's pass card AND alert banner MUST clear immediately!
    await page.getByRole('button', { name: /Track token TK-02/ }).click()
    await expect(page.locator('#turn-alert-banner')).toHaveCount(0)
    await expect(page.getByText(`Ref ${firstId.slice(0, 8).toUpperCase()}`)).toHaveCount(0)

    // Release delayed TK-02 response and verify TK-02 renders cleanly with no TK-01 alert
    await expect.poll(() => delaySecondResolve !== null).toBe(true)
    delaySecondResolve?.()
    await expect(page.getByText(`Ref ${secondId.slice(0, 8).toUpperCase()}`)).toBeVisible()
    await expect(page.locator('#turn-alert-banner')).toHaveCount(0)
  })

  test('Mobile header at 375x812 has zero overflow/overlap in EN/HI x auth/unauth x light/dark', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 })

    const checkHeaderGeometry = async (label: string) => {
      const result = await page.evaluate(() => {
        const overflow = document.documentElement.scrollWidth - window.innerWidth
        const header = document.querySelector('header')
        if (!header) return { overflow, ok: false, reason: 'missing header' }
        const hRect = header.getBoundingClientRect()
        const controls = Array.from(
          header.querySelectorAll('a, button, select')
        ).filter((el) => {
          const style = window.getComputedStyle(el)
          const r = el.getBoundingClientRect()
          return style.display !== 'none' && style.visibility !== 'hidden' && r.width > 0 && r.height > 0
        })
        for (const el of controls) {
          const r = el.getBoundingClientRect()
          if (r.right > hRect.right + 1 || r.left < hRect.left - 1) {
            return {
              overflow,
              ok: false,
              reason: `clipped control: ${el.id || el.textContent?.trim()}`,
            }
          }
        }
        for (let i = 0; i < controls.length; i += 1) {
          const a = controls[i].getBoundingClientRect()
          for (let j = i + 1; j < controls.length; j += 1) {
            if (controls[i].contains(controls[j]) || controls[j].contains(controls[i])) continue
            const b = controls[j].getBoundingClientRect()
            const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left)
            const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
            if (overlapX > 1 && overlapY > 1) {
              return {
                overflow,
                ok: false,
                reason: `overlap: ${controls[i].id || controls[i].textContent?.trim()} vs ${controls[j].id || controls[j].textContent?.trim()}`,
              }
            }
          }
        }
        return { overflow, ok: true, reason: '' }
      })
      expect(result.overflow, `${label} horizontal overflow`).toBeLessThanOrEqual(1)
      expect(result.ok, `${label} header geometry: ${result.reason}`).toBe(true)
    }

    // Unauthenticated matrix: EN/HI x light/dark
    await page.goto('/')
    for (const lang of ['en', 'hi'] as const) {
      await page.locator('#language-select').selectOption(lang)
      for (const mode of ['light', 'dark'] as const) {
        const isDarkNow = await page.evaluate(() =>
          document.documentElement.classList.contains('dark')
        )
        if ((mode === 'dark') !== isDarkNow) {
          await page.locator('#btn-theme-toggle').click()
        }
        await checkHeaderGeometry(`unauth-${lang}-${mode}`)
      }
    }

    // Authenticated matrix: EN/HI x light/dark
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
    await page.route('**/api/v1/auth/refresh', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          access_token: 'mock-token',
          token_type: 'bearer',
          expires_in: 900,
          user: {
            id: '99999999-9999-4000-8000-000000000002',
            email: 'hdr@example.test',
            full_name: 'Header Citizen',
            role: 'CITIZEN',
            is_active: true,
          },
        }),
      })
    )
    await page.route('**/api/v1/queue/me/sessions*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: [],
          total: 0,
          limit: 20,
          offset: 0,
          has_more: false,
          data_fetched_at: new Date().toISOString(),
        }),
      })
    )

    await page.goto('/')
    await expect(page.locator('#btn-logout')).toBeVisible()
    for (const lang of ['en', 'hi'] as const) {
      await page.locator('#language-select').selectOption(lang)
      for (const mode of ['light', 'dark'] as const) {
        const isDarkNow = await page.evaluate(() =>
          document.documentElement.classList.contains('dark')
        )
        if ((mode === 'dark') !== isDarkNow) {
          await page.locator('#btn-theme-toggle').click()
        }
        await checkHeaderGeometry(`auth-${lang}-${mode}`)
      }
    }
  })

  test('AUD-06: HTTP 403 and session expiry clear queless_active_session_id without breaking token switch', async ({
    page,
  }) => {
    const unauthorizedItem = buildMockSessionItem(1, 'UA-01', 'WAITING', 2)
    const validItem = buildMockSessionItem(2, 'OK-02', 'WAITING', 5)
    let refreshShouldFail = false
    let statusShouldReturn401 = false

    await page.addInitScript((sid) => {
      localStorage.setItem('queless_active_session_id', sid)
    }, unauthorizedItem.session.id)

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

    await page.route('**/api/v1/auth/refresh', (route) => {
      if (refreshShouldFail) {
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
          access_token: 'mock-token',
          token_type: 'bearer',
          expires_in: 900,
          user: {
            id: '99999999-9999-4000-8000-000000000003',
            email: 'aud06@example.test',
            full_name: 'AUD06 Citizen',
            role: 'CITIZEN',
            is_active: true,
          },
        }),
      })
    })

    await page.route('**/api/v1/queue/me/sessions*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'Cache-Control': 'no-store' },
        body: JSON.stringify({
          items: [unauthorizedItem, validItem],
          total: 2,
          limit: 20,
          offset: 0,
          has_more: false,
          data_fetched_at: new Date().toISOString(),
        }),
      })
    )

    await page.route('**/api/v1/queue/*/status', (route) => {
      const url = route.request().url()
      if (statusShouldReturn401) {
        return route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: JSON.stringify({ detail: 'Token expired' }),
        })
      }
      if (url.includes(unauthorizedItem.session.id)) {
        return route.fulfill({
          status: 403,
          contentType: 'application/json',
          body: JSON.stringify({ detail: 'You are not authorized to view this queue session' }),
        })
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          session: validItem.session,
          service: {
            id: validItem.service_id,
            location_id: validItem.facility_id,
            name: validItem.service_name,
            status: 'active',
            created_at: validItem.session.created_at,
            updated_at: validItem.session.updated_at,
          },
          position: validItem.position,
          people_ahead: validItem.people_ahead,
          queue_state: { waiting_count: 6, in_service_count: 0, active_counters: 1 },
          estimated_wait: { is_available: false, sample_size: 0, model_version: 'v1' },
          is_simulated: false,
        }),
      })
    })

    await page.goto('/tokens')
    await expect(
      page.getByText('You are not authorized to view this queue session')
    ).toBeVisible()
    // 403 must clear the unauthorized stored session ID immediately
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem('queless_active_session_id')))
      .toBeNull()

    // Switching to a legitimate second token must still work normally and persist its ID
    await page.getByRole('button', { name: /Track token OK-02/ }).click()
    await expect(
      page.getByText(`Ref ${validItem.session.id.slice(0, 8).toUpperCase()}`)
    ).toBeVisible()
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem('queless_active_session_id')))
      .toBe(validItem.session.id)

    // Session expiry (401 on refresh) must clear queless_active_session_id from localStorage
    refreshShouldFail = true
    statusShouldReturn401 = true
    await page.getByRole('button', { name: 'Refresh status' }).click()
    await expect(
      page.getByText('Your session has expired. Please sign in again to continue.')
    ).toBeVisible()
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem('queless_active_session_id')))
      .toBeNull()
  })
})
