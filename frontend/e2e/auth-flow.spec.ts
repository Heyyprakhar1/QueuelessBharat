import { expect, test } from '@playwright/test'

const BACKEND_URL = process.env.E2E_BACKEND_URL || 'http://localhost:8001'

let adminToken: string
let locationId: string

test.beforeAll(async ({ request }) => {
  // 1. Authenticate as Admin
  const loginResp = await request.post(`${BACKEND_URL}/api/v1/auth/login`, {
    data: {
      email: 'admin@queless.gov.in',
      password: 'queuelessbharat',
    },
  })
  expect(loginResp.status()).toBe(200)
  const loginData = await loginResp.json()
  adminToken = loginData.access_token
  expect(adminToken).toBeTruthy()

  // 2. Ensure base location exists
  const locResp = await request.post(`${BACKEND_URL}/api/v1/locations`, {
    headers: { Authorization: `Bearer ${adminToken}` },
    data: {
      name: 'AIIMS Central Hospital Bhopal',
      category: 'hospital',
      address: 'Saket Nagar',
      city: 'Bhopal',
      state: 'Madhya Pradesh',
      timezone: 'Asia/Kolkata',
      data_provenance: 'simulated',
    },
  })
  const loc = await locResp.json()
  locationId = loc.id
})

// Helper to create an isolated service and active counter for clean test runs
async function setupIsolatedService(request: any, name: string) {
  const svcResp = await request.post(`${BACKEND_URL}/api/v1/services`, {
    headers: { Authorization: `Bearer ${adminToken}` },
    data: {
      location_id: locationId,
      name: `000-${name} ${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      description: 'M4 Auth & RBAC service track',
      data_provenance: 'simulated',
    },
  })
  const svc = await svcResp.json()

  const cntResp = await request.post(`${BACKEND_URL}/api/v1/counters`, {
    headers: { Authorization: `Bearer ${adminToken}` },
    data: {
      service_id: svc.id,
      name: 'Counter 1',
      status: 'active',
    },
  })
  const cnt = await cntResp.json()

  // Register dedicated operator assigned to this service for testing authorized counter actions
  const opEmail = `op.${svc.id.slice(0, 8)}@queless.gov.in`
  const opPass = 'StrongOpPass!2026'
  await request.post(`${BACKEND_URL}/api/v1/auth/admin/users`, {
    headers: { Authorization: `Bearer ${adminToken}` },
    data: {
      email: opEmail,
      password: opPass,
      full_name: '',
      role: 'OPERATOR',
      assigned_service_id: svc.id,
    },
  })

  return { serviceId: svc.id, serviceName: svc.name, counterId: cnt.id, opEmail, opPass }
}

// Helper to login as citizen via staff password login for test speed
async function loginAsCitizenHelper(
  page: any,
  name = 'Citizen Amit Sharma',
  email = 'citizen@queless.gov.in'
) {
  await page.click('#btn-open-citizen-access')
  await page.click('#tab-login')
  await page.fill('#input-login-email', email)
  await page.fill('#input-login-password', 'queuelessbharat')
  await page.click('#btn-submit-login')
  await expect(page.locator('#auth-user-badge')).toContainText(name)
  await expect(page.locator('#auth-role-badge')).toHaveText('CITIZEN')
}

test.describe('QueuelessBharat — Milestone 4 & 6.2 Auth & RBAC Suite', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/simulation')
    await page.evaluate(() => localStorage.clear())
    await page.reload()
  })

  test('Regression: Logged-out header displays Citizen Access and omits standalone Staff Portal button', async ({
    page,
  }) => {
    await page.goto('/simulation')
    // 1. Citizen Access button is visible
    await expect(page.locator('#btn-open-citizen-access')).toBeVisible()

    // 2. Standalone Staff Portal button is absent from DOM
    await expect(page.locator('#btn-open-auth')).toHaveCount(0)

    // 3. Staff login remains reachable through Citizen Access -> Staff Portal tab
    await page.click('#btn-open-citizen-access')
    await expect(page.locator('#tab-citizen')).toBeVisible()
    await expect(page.locator('#tab-login')).toBeVisible()
    await page.click('#tab-login')
    await expect(page.locator('#input-login-email')).toBeVisible()
    await expect(page.locator('#input-login-password')).toBeVisible()
    await expect(page.locator('#btn-submit-login')).toBeVisible()
  })

  test('Scenario 1: Successful login displays identity and role in browser UI', async ({
    page,
  }) => {
    await page.goto('/simulation')
    await expect(page.locator('#btn-open-citizen-access')).toBeVisible()
    await expect(page.locator('#btn-open-auth')).toHaveCount(0)

    // Open staff login via Citizen Access -> Staff Portal tab
    await page.click('#btn-open-citizen-access')
    await page.click('#tab-login')
    await page.fill('#input-login-email', 'citizen@queless.gov.in')
    await page.fill('#input-login-password', 'queuelessbharat')
    await page.click('#btn-submit-login')

    // Verify UI reflects citizen identity and role
    await expect(page.locator('#auth-user-badge')).toContainText('Citizen Amit Sharma')
    await expect(page.locator('#auth-role-badge')).toHaveText('CITIZEN')
    await expect(page.locator('#btn-logout')).toBeVisible()

    // Verify HttpOnly refresh cookie is established and NO access token is persisted in localStorage
    const storedToken = await page.evaluate(() => localStorage.getItem('queless_access_token'))
    const storedUser = await page.evaluate(() => localStorage.getItem('queless_auth_user'))
    expect(storedToken).toBeNull()
    expect(storedUser).toBeNull()

    const cookies = await page.context().cookies()
    const refreshCookie = cookies.find((c) => c.name === 'qb_refresh_token')
    expect(refreshCookie).toBeTruthy()
    expect(refreshCookie?.httpOnly).toBe(true)
    expect(refreshCookie?.sameSite).toBe('Lax')
    expect(refreshCookie?.path).toBe('/api/v1/auth')
  })

  test('Scenario 1b: Google Citizen Sign-in provides verified token and retires legacy bypass', async ({
    page,
    request,
  }) => {
    await page.goto('/simulation')
    await expect(page.locator('#btn-open-citizen-access')).toBeVisible()

    // 1. Verify signed-out Token Desk state
    await expect(page.locator('#token-desk-signed-out')).toBeVisible()
    await expect(page.getByText('Citizen Sign-In Required')).toBeVisible()
    await expect(page.locator('#btn-desk-signin')).toBeVisible()

    // 2. Open citizen access modal
    await page.click('#btn-open-citizen-access')
    await expect(page.getByText('Citizen Sign-In', { exact: true })).toBeVisible()
    await expect(page.locator('#btn-google-signin-fallback')).toBeVisible()

    // 3. Mock Google OAuth endpoint and trigger simulated Google sign-in
    await page.route('**/api/v1/auth/google', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          access_token: 'mock-google-citizen-access-token',
          token_type: 'bearer',
          expires_in: 900,
          user: {
            id: '11111111-1111-1111-1111-111111111111',
            email: 'google.citizen@example.com',
            full_name: 'Google Citizen Verified',
            role: 'CITIZEN',
            is_active: true,
            assigned_service_id: null,
            created_at: new Date().toISOString(),
          },
        }),
      })
    })

    await page.evaluate(async () => {
      if (window.__queless_simulate_google_auth) {
        await window.__queless_simulate_google_auth('mock-google-id-token')
      }
    })

    // 4. Verify citizen identity and role in UI, with zero web storage token persistence
    await expect(page.locator('#auth-user-badge')).toContainText('Google Citizen Verified')
    await expect(page.locator('#auth-role-badge')).toHaveText('CITIZEN')
    await expect(page.locator('#desk-verified-identity')).toContainText('Google Citizen Verified')

    const storedToken = await page.evaluate(() => localStorage.getItem('queless_access_token'))
    const sessionToken = await page.evaluate(() => sessionStorage.getItem('queless_access_token'))
    expect(storedToken).toBeNull()
    expect(sessionToken).toBeNull()

    // 5. Verify legacy citizen-access endpoint is permanently retired (HTTP 410)
    const retiredResp = await request.post(`${BACKEND_URL}/api/v1/auth/citizen-access`, {
      data: { full_name: 'Bypass Attempt', email: 'bypass@example.com' },
    })
    expect(retiredResp.status()).toBe(410)
  })

  test('Scenario 2: Invalid login credentials display browser-visible error', async ({
    page,
  }) => {
    await page.goto('/simulation')
    await page.click('#btn-open-citizen-access')
    await page.click('#tab-login')

    await page.fill('#input-login-email', 'citizen@queless.gov.in')
    await page.fill('#input-login-password', 'WrongPassword123!')
    await page.click('#btn-submit-login')

    // Error banner should appear
    await expect(page.locator('#auth-error-msg')).toBeVisible()
    await expect(page.locator('#auth-error-msg')).toContainText('Incorrect email or password')

    // User should remain unauthenticated
    await expect(page.locator('#auth-user-badge')).not.toBeVisible()
    const token = await page.evaluate(() => localStorage.getItem('queless_access_token'))
    expect(token).toBeNull()
  })

  test('Scenario 3: Authenticated citizen joins queue with authenticated check-in', async ({
    page,
    request,
  }) => {
    const { serviceId } = await setupIsolatedService(request, 'Citizen OPD Consultation')

    await page.goto('/simulation')
    await loginAsCitizenHelper(page)

    // Select service and join queue
    await page.selectOption('#facility-service', { value: serviceId })

    const checkInPromise = page.waitForResponse(
      (resp) => resp.url().includes('/api/v1/queue/check-in') && resp.status() === 201
    )
    await page.click('#btn-join-queue')

    const checkInResp = await checkInPromise
    const checkInData = await checkInResp.json()
    expect(checkInData.status).toBe('WAITING')

    // Verify ticket UI rendered
    await expect(page.getByText('WAITING IN LINE', { exact: true })).toBeVisible()
    await expect(page.locator(`text=${checkInData.id}`)).toBeVisible()
    await expect(page.locator('text=#1')).toBeVisible()
  })

  test('Scenario 4: Citizen is rejected with 403 Forbidden when calling operator actions', async ({
    page,
    request,
  }) => {
    const { serviceId } = await setupIsolatedService(request, 'Citizen RBAC Guard')

    await page.goto('/simulation')
    await loginAsCitizenHelper(page)

    await page.selectOption('#facility-service', { value: serviceId })
    await page.click('#btn-join-queue')
    await expect(page.getByText('WAITING IN LINE', { exact: true })).toBeVisible()

    // Verify staff-only counter controls are not exposed to ordinary citizen accounts
    await expect(page.locator('#operator-role-indicator')).not.toBeVisible()
    await expect(page.locator('#btn-operator-start')).not.toBeVisible()
    await expect(page.locator('#btn-operator-complete')).not.toBeVisible()

    // Verify no localStorage token stored and direct API call by Citizen is rejected with 403 Forbidden
    expect(await page.evaluate(() => localStorage.getItem('queless_access_token'))).toBeNull()
    const sessionId = await page.evaluate(() => localStorage.getItem('queless_active_session_id'))
    const citApiLogin = await request.post(`${BACKEND_URL}/api/v1/auth/login`, {
      data: { email: 'citizen@queless.gov.in', password: 'queuelessbharat' },
    })
    expect(citApiLogin.status()).toBe(200)
    const token = (await citApiLogin.json()).access_token
    const rbacResp = await request.post(`${BACKEND_URL}/api/v1/queue/${sessionId}/start`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    expect(rbacResp.status()).toBe(403)
    const errBody = await rbacResp.json()
    expect(errBody.detail).toContain('lacks permission for this action')

    // Ticket status remains WAITING
    await expect(page.getByText('WAITING IN LINE', { exact: true })).toBeVisible()
  })

  test('Scenario 5: Authenticated operator can call participant into service and complete', async ({
    page,
    request,
  }) => {
    const { serviceId, opEmail, opPass } = await setupIsolatedService(
      request,
      'Operator Workflow Desk'
    )

    // Step 1: Citizen creates a ticket
    await page.goto('/simulation')
    await loginAsCitizenHelper(page)

    await page.selectOption('#facility-service', { value: serviceId })
    await page.click('#btn-join-queue')
    await expect(page.getByText('WAITING IN LINE', { exact: true })).toBeVisible()

    const sessionId = await page.evaluate(() =>
      localStorage.getItem('queless_active_session_id')
    )
    expect(sessionId).toBeTruthy()

    // Step 2: Switch to Operator assigned to this service
    await page.click('#btn-logout')
    await expect(page.locator('#btn-open-citizen-access')).toBeVisible()
    await expect(page.locator('#btn-open-auth')).toHaveCount(0)

    // Verify logout cleared citizen session from localStorage
    expect(await page.evaluate(() => localStorage.getItem('queless_active_session_id'))).toBeNull()

    await page.click('#btn-open-citizen-access')
    await page.click('#tab-login')
    await page.fill('#input-login-email', opEmail)
    await page.fill('#input-login-password', opPass)
    await page.click('#btn-submit-login')

    await expect(page.locator('#auth-user-badge')).toHaveText('Operator')
    await expect(page.locator('#auth-user-badge')).not.toContainText('Rajesh')
    await expect(page.locator('#auth-role-badge')).toHaveText('OPERATOR')

    // Operator is routed directly into Operator Workspace
    await expect(page.locator('#operator-role-indicator')).toContainText('Authorized (OPERATOR)')

    // Citizen session is visible in waiting queue
    const waitingQueueList = page.locator('#operator-waiting-queue-list')
    await expect(waitingQueueList).toBeVisible()
    await expect(waitingQueueList).toContainText(sessionId.slice(0, 8))

    // Step 3: Operator starts service (200 OK)
    const startPromise = page.waitForResponse(
      (resp) => resp.url().includes('/start') && resp.status() === 200
    )
    await page.click('#btn-operator-start')
    await startPromise

    await expect(page.locator('text=COUNTER ACTIVE: IN SERVICE')).toBeVisible()

    // Step 4: Operator marks service completed (200 OK)
    const completePromise = page.waitForResponse(
      (resp) => resp.url().includes('/complete') && resp.status() === 200
    )
    await page.click('#btn-operator-complete')
    await completePromise

    await expect(page.getByText('No active participant currently seated at this desk')).toBeVisible()

    // Verify DB reflects COMPLETED
    const dbStatus = await (
      await request.get(`${BACKEND_URL}/api/v1/queue/${sessionId}/status`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      })
    ).json()
    expect(dbStatus.session.status).toBe('COMPLETED')
  })

  test('Scenario 6: Unauthorized resource access (BOLA/IDOR) is rejected', async ({
    page,
    request,
  }) => {
    const { serviceId } = await setupIsolatedService(request, 'IDOR BOLA Verification')

    // Citizen A joins queue and gets sessionId
    await page.goto('/simulation')
    await loginAsCitizenHelper(page)

    await page.selectOption('#facility-service', { value: serviceId })
    await page.click('#btn-join-queue')
    await expect(page.getByText('WAITING IN LINE', { exact: true })).toBeVisible()

    const sessionA = await page.evaluate(() =>
      localStorage.getItem('queless_active_session_id')
    )
    expect(sessionA).toBeTruthy()

    // Citizen A logs out
    await page.click('#btn-logout')
    await expect(page.locator('#btn-open-citizen-access')).toBeVisible()
    await expect(page.locator('#btn-open-auth')).toHaveCount(0)

    // Register Citizen B
    const uniqueB = `citizen.b.${Date.now()}@example.com`
    await page.click('#btn-open-citizen-access')
    await page.click('#tab-register')
    await page.fill('#input-register-name', 'Citizen B Non-Owner')
    await page.fill('#input-register-email', uniqueB)
    await page.fill('#input-register-password', 'queuelessbharat')
    await page.click('#btn-submit-register')

    await expect(page.locator('#auth-user-badge')).toContainText('Citizen B Non-Owner')

    // Citizen B attempts to access Citizen A's ticket session via localStorage injection
    await page.evaluate((sid) => {
      localStorage.setItem('queless_active_session_id', sid!)
    }, sessionA)

    const status403Promise = page.waitForResponse(
      (resp) => resp.url().includes(`/api/v1/queue/${sessionA}/status`) && resp.status() === 403
    )
    await page.reload()
    const statusResp = await status403Promise
    const errBody = await statusResp.json()
    expect(errBody.detail).toContain('You are not authorized to view this queue session')

    // Verify UI handles the BOLA error gracefully without crash
    await expect(page.locator('#citizen-error-msg')).toBeVisible()
    await expect(page.locator('#citizen-error-msg')).toContainText(
      'You do not have permission to perform this action.'
    )
  })

  test('Scenario 7: Logout clears session and removes authenticated access', async ({
    page,
  }) => {
    await page.goto('/simulation')
    await loginAsCitizenHelper(page)
    await expect(page.locator('#auth-user-badge')).toBeVisible()

    // Click logout
    await page.click('#btn-logout')

    // Badges disappear
    await expect(page.locator('#auth-user-badge')).not.toBeVisible()
    await expect(page.locator('#auth-role-badge')).not.toBeVisible()
    await expect(page.locator('#btn-open-citizen-access')).toBeVisible()
    await expect(page.locator('#btn-open-auth')).toHaveCount(0)

    // LocalStorage keys remain absent and reload stays signed out (cookie revoked server-side)
    const token = await page.evaluate(() => localStorage.getItem('queless_access_token'))
    const user = await page.evaluate(() => localStorage.getItem('queless_auth_user'))
    expect(token).toBeNull()
    expect(user).toBeNull()

    await page.reload()
    await expect(page.locator('#btn-open-citizen-access')).toBeVisible()
    await expect(page.locator('#auth-user-badge')).not.toBeVisible()
  })

  test('Scenario 8: Page refresh restores auth state and identity via HttpOnly refresh cookie without localStorage', async ({
    page,
  }) => {
    await page.goto('/simulation')
    await loginAsCitizenHelper(page)
    await expect(page.locator('#auth-user-badge')).toContainText('Citizen Amit Sharma')
    await expect(page.locator('#auth-role-badge')).toHaveText('CITIZEN')
    expect(await page.evaluate(() => localStorage.getItem('queless_access_token'))).toBeNull()

    // Reload page -> expects POST /api/v1/auth/refresh restoration
    const refreshPromise = page.waitForResponse(
      (resp) => resp.url().includes('/api/v1/auth/refresh') && resp.status() === 200
    )
    await page.reload()
    await refreshPromise

    // Verify auth persists cleanly in memory across refresh
    await expect(page.locator('#auth-user-badge')).toContainText('Citizen Amit Sharma')
    await expect(page.locator('#auth-role-badge')).toHaveText('CITIZEN')
    await expect(page.locator('#btn-logout')).toBeVisible()
    expect(await page.evaluate(() => localStorage.getItem('queless_access_token'))).toBeNull()
  })

  test('Scenario 9: Legacy localStorage and sessionStorage auth tokens are purged cleanly on load', async ({
    page,
  }) => {
    await page.goto('/simulation')

    // Inject legacy web storage tokens prior to boot
    await page.evaluate(() => {
      localStorage.setItem('queless_access_token', 'legacy.long.lived.jwt.token')
      localStorage.setItem(
        'queless_auth_user',
        JSON.stringify({ full_name: 'Legacy User', role: 'ADMIN' })
      )
      sessionStorage.setItem('queless_access_token', 'legacy.session.jwt')
    })

    await page.reload()

    // App purges legacy keys and remains unauthenticated
    await expect(page.locator('#btn-open-citizen-access')).toBeVisible()
    await expect(page.locator('#btn-open-auth')).toHaveCount(0)
    await expect(page.locator('#auth-user-badge')).not.toBeVisible()

    expect(await page.evaluate(() => localStorage.getItem('queless_access_token'))).toBeNull()
    expect(await page.evaluate(() => localStorage.getItem('queless_auth_user'))).toBeNull()
    expect(await page.evaluate(() => sessionStorage.getItem('queless_access_token'))).toBeNull()
  })

  test('Scenario 10: Complete lifecycle from Join to Dismiss with authenticated role switching', async ({
    page,
    request,
  }) => {
    const { serviceId, opEmail, opPass } = await setupIsolatedService(
      request,
      'Full Flow Lifecycle'
    )

    // 1. Citizen joins
    await page.goto('/simulation')
    await loginAsCitizenHelper(page)

    await page.selectOption('#facility-service', { value: serviceId })
    await page.click('#btn-join-queue')
    await expect(page.getByText('WAITING IN LINE', { exact: true })).toBeVisible()

    const sessionId = await page.evaluate(() =>
      localStorage.getItem('queless_active_session_id')
    )
    expect(sessionId).toBeTruthy()

    // 2. Switch to Operator assigned to this service
    await page.click('#btn-logout')
    await expect(page.locator('#btn-open-citizen-access')).toBeVisible()
    await expect(page.locator('#btn-open-auth')).toHaveCount(0)

    await page.click('#btn-open-citizen-access')
    await page.click('#tab-login')
    await page.fill('#input-login-email', opEmail)
    await page.fill('#input-login-password', opPass)
    await page.click('#btn-submit-login')

    await expect(page.locator('#auth-user-badge')).toHaveText('Operator')
    await expect(page.locator('#auth-user-badge')).not.toContainText('Rajesh')
    await expect(page.locator('#operator-role-indicator')).toContainText('Authorized (OPERATOR)')

    // 3. Operator starts service in Operator Workspace
    await page.click('#btn-operator-start')
    await expect(page.locator('text=COUNTER ACTIVE: IN SERVICE')).toBeVisible()

    // 4. Operator completes service
    await page.click('#btn-operator-complete')
    await expect(page.getByText('No active participant currently seated at this desk')).toBeVisible()

    // 5. Citizen logs back in on simulation desk, and loads their completed ticket
    await page.click('#btn-logout')
    await page.goto('/simulation')
    await loginAsCitizenHelper(page)
    await page.evaluate((sid) => {
      localStorage.setItem('queless_active_session_id', sid!)
    }, sessionId)
    await page.reload()

    await expect(page.getByText('COMPLETED', { exact: true })).toBeVisible()
    await page.click('button:has-text("Take New Token")')
    await expect(page.locator('#btn-join-queue')).toBeVisible()
  })

  test('Scenario 11: Stale session (404) auto-recovers cleanly and allows issuing a new token', async ({
    page,
  }) => {
    await page.goto('/simulation')
    await loginAsCitizenHelper(page)

    // Inject a non-existent / stale session ID into localStorage
    const staleUUID = '00000000-0000-0000-0000-000000000000'
    await page.evaluate((sid) => {
      localStorage.setItem('queless_active_session_id', sid)
    }, staleUUID)

    // Reload page
    await page.reload()

    // Expect the recoverable notice banner to appear
    await expect(page.locator('#stale-session-notice')).toBeVisible()
    await expect(page.locator('#stale-session-notice')).toContainText(
      'Your previous queue session is no longer active'
    )

    // Token desk must be in clean 'Issue Digital Token' state
    await expect(page.locator('#btn-join-queue')).toBeVisible()
    await expect(page.locator('#btn-join-queue')).toBeEnabled()

    // Stale session ID must have been cleared from localStorage
    const storedSession = await page.evaluate(() =>
      localStorage.getItem('queless_active_session_id')
    )
    expect(storedSession).toBeNull()
  })

  test('Scenario 12: Citizen Access modal displays Configuration Required notice when Google Client ID is unconfigured', async ({
    page,
  }) => {
    // Intercept Google config to ensure unconfigured state
    await page.route('**/api/v1/auth/google/config', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ enabled: false, client_id: null }),
      })
    })

    await page.goto('/simulation')
    await page.click('#btn-open-citizen-access')
    await expect(page.getByText('Google Sign-In Unavailable')).toBeVisible()
    await expect(
      page.getByText('Google sign-in is not available right now')
    ).toBeVisible()
  })

  test('Scenario 13: Citizen Access modal displays Configuration Required notice when Google config endpoint fails or is unavailable', async ({
    page,
  }) => {
    // Intercept Google config and simulate endpoint failure / 500 error
    await page.route('**/api/v1/auth/google/config', async (route) => {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ detail: 'Service Unavailable' }),
      })
    })

    await page.goto('/simulation')
    await page.click('#btn-open-citizen-access')
    await expect(page.getByText('Google Sign-In Unavailable')).toBeVisible()
    await expect(
      page.getByText('Google sign-in is not available right now')
    ).toBeVisible()
  })

  test('Scenario 14: Direct URL route checking enforces fail-closed RBAC across citizen, operator and admin workspaces', async ({
    page,
  }) => {
    // 1. Unauthenticated direct access to /#admin fails closed
    await page.goto('/#admin')
    const alert = page.locator('#route-access-notice')
    await expect(alert).toBeVisible()
    await expect(alert).toContainText('Please sign in with an Administrator account')

    // 2. Unauthenticated direct access to /#operator fails closed
    await page.goto('/#operator')
    await expect(alert).toBeVisible()
    await expect(alert).toContainText('Please sign in with an Operator or Administrator account')

    // 3. Authenticate as Citizen and verify both /#admin and /#operator are blocked
    await page.click('#btn-open-citizen-access')
    await page.click('#tab-login')
    await page.fill('#input-login-email', 'citizen@queless.gov.in')
    await page.fill('#input-login-password', 'queuelessbharat')
    await page.click('#btn-submit-login')
    await expect(page.locator('#auth-role-badge')).toHaveText('CITIZEN')

    await page.goto('/#admin')
    await expect(alert).toBeVisible()
    await expect(alert).toContainText('Administrator credentials required')

    await page.goto('/#operator')
    await expect(alert).toBeVisible()
    await expect(alert).toContainText('Operator credentials required')

    // 4. Authenticate as Admin and verify Admin Workspace and Operator Desk load
    await page.click('#btn-logout')
    await expect(page.locator('#btn-open-citizen-access')).toBeVisible()
    await expect(page.locator('#btn-open-auth')).toHaveCount(0)
    await page.click('#btn-open-citizen-access')
    await page.click('#tab-login')
    await page.fill('#input-login-email', 'admin@queless.gov.in')
    await page.fill('#input-login-password', 'queuelessbharat')
    await page.click('#btn-submit-login')
    await expect(page.locator('#auth-role-badge')).toHaveText('ADMIN')

    await page.goto('/#admin')
    await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible()
    await expect(page.getByRole('navigation', { name: 'Control Center navigation' })).toBeVisible()

    await page.goto('/#operator')
    await expect(page.locator('#operator-role-indicator')).toBeVisible()
  })

  test('Scenario 15: No duplicate token rendering and clean operator login without citizen token', async ({
    page,
  }) => {
    await page.goto('/simulation')
    // In citizen view on default tab, exactly one token desk exists in DOM (Column 3)
    await expect(page.locator('#citizen-token-desk-section')).toHaveCount(1)

    // Switch to myTokens tab: exactly one token desk exists in DOM (Column 2)
    await page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('link', { name: 'My Tokens' }).click()
    await expect(page.locator('#citizen-token-desk-section')).toHaveCount(1)

    // Clean login as operator without any citizen token in browser
    await page.click('#btn-open-citizen-access')
    await page.click('#tab-login')
    await page.fill('#input-login-email', 'operator@queless.gov.in')
    await page.fill('#input-login-password', 'queuelessbharat')
    await page.click('#btn-submit-login')

    await expect(page.locator('#auth-role-badge')).toHaveText('OPERATOR')
    await expect(page.locator('#auth-user-badge')).toHaveText('Operator')
    await expect(page.locator('#auth-user-badge')).not.toContainText('Rajesh')
    // Dedicated Operator Desk is mounted at top-level
    await expect(page.locator('#operator-role-indicator')).toContainText('Authorized (OPERATOR)')
    await expect(page.getByRole('strong')).toContainText('Admissions & Merit List Verification')
    // Token desk is NOT in DOM while in operator workspace
    await expect(page.locator('#citizen-token-desk-section')).toHaveCount(0)
  })

  test('Scenario 16: Operator identity displays neutral "Operator" fallback for unnamed accounts and real name for named profiles', async ({
    page,
    request,
  }) => {
    // 1. Unnamed operator displays neutral "Operator"
    await page.goto('/simulation')
    await page.click('#btn-open-citizen-access')
    await page.click('#tab-login')
    await page.fill('#input-login-email', 'operator@queless.gov.in')
    await page.fill('#input-login-password', 'queuelessbharat')
    await page.click('#btn-submit-login')

    const userBadge = page.locator('#auth-user-badge')
    await expect(userBadge).toBeVisible()
    await expect(userBadge).toHaveText('Operator')
    await expect(userBadge).not.toContainText('Rajesh')

    // 2. Named operator displays their explicitly provided profile name
    await page.click('#btn-logout')

    const customOpEmail = `operator.custom.${Date.now()}@queless.gov.in`
    const customOpPass = 'StrongOpPass!2026'
    const customOpName = 'Priya Sharma'
    await request.post(`${BACKEND_URL}/api/v1/auth/admin/users`, {
      headers: { Authorization: `Bearer ${adminToken}` },
      data: {
        email: customOpEmail,
        password: customOpPass,
        full_name: customOpName,
        role: 'OPERATOR',
      },
    })

    await page.click('#btn-open-citizen-access')
    await page.click('#tab-login')
    await page.fill('#input-login-email', customOpEmail)
    await page.fill('#input-login-password', customOpPass)
    await page.click('#btn-submit-login')

    await expect(page.locator('#auth-user-badge')).toHaveText(customOpName)
    await expect(page.locator('#auth-role-badge')).toHaveText('OPERATOR')
  })

  test('P0 End-to-End: staff request -> Admin selects service and approves -> operator signs in -> operator desk access succeeds', async ({
    page,
    request,
  }) => {
    // 1. Setup isolated service for deterministic assignment and assertion
    const isolatedSvcName = `Licence Counter Track ${Date.now()}`
    const svcResp = await request.post(`${BACKEND_URL}/api/v1/services`, {
      headers: { Authorization: `Bearer ${adminToken}` },
      data: {
        location_id: locationId,
        name: isolatedSvcName,
        description: 'P0 Operator Approval Track',
      },
    })
    expect(svcResp.status()).toBe(201)
    const svc = await svcResp.json()
    const serviceId = svc.id

    const staffEmail = `staff.approval.${Date.now()}.${Math.random().toString(36).slice(2, 6)}@queless.gov.in`
    const staffPassword = 'StrongOpPass!2026'
    const staffName = 'Officer Sunita Rao'

    // 2. Staff self-service request through the UI
    await page.click('#btn-open-citizen-access')
    await page.click('#tab-login')
    await page.click('#btn-switch-staff-request')

    await page.fill('#input-staff-request-name', staffName)
    await page.fill('#input-staff-request-email', staffEmail)
    await page.fill('#input-staff-request-password', staffPassword)
    await page.fill('#input-staff-request-note', 'DL Renewal Service Desk')
    await page.click('#btn-submit-staff-request')

    // Confirmation message shown to requesting staff
    await expect(page.getByText(/Staff account request submitted!/i)).toBeVisible()
    await page.click('#btn-close-modal')

    // 3. Pending operator attempts login before approval -> Rejected with 403 Forbidden
    await page.click('#btn-open-citizen-access')
    await page.click('#tab-login')
    await page.fill('#input-login-email', staffEmail)
    await page.fill('#input-login-password', staffPassword)
    await page.click('#btn-submit-login')

    await expect(page.locator('#auth-error-msg')).toBeVisible()
    await expect(page.locator('#auth-error-msg')).toContainText('Account Pending Approval')
    await page.click('#btn-close-modal')

    // 4. Admin logs in to approve the staff account
    await page.click('#btn-open-citizen-access')
    await page.click('#tab-login')
    await page.fill('#input-login-email', 'admin@queless.gov.in')
    await page.fill('#input-login-password', 'queuelessbharat')
    await page.click('#btn-submit-login')

    await expect(page.locator('#auth-role-badge')).toHaveText('ADMIN')

    // Navigate to Team & Staff management inside Startup Control Center
    await page.getByRole('navigation', { name: 'Control Center navigation' }).getByRole('link', { name: /Staff/i }).click()
    await expect(page).toHaveURL(/\/control\/team$/)

    // Locate the pending operator row
    const opRow = page.locator('tr', { hasText: staffEmail })
    await expect(opRow).toBeVisible()
    await expect(opRow.locator('text=Pending Approval')).toBeVisible()

    // 5. Admin opens approval modal
    await opRow.locator('button[id^="btn-approve-"]').click()
    await expect(page.locator('#approval-modal-title')).toBeVisible()
    await expect(page.locator('#approval-modal-title')).toContainText('Approve Staff Operator')

    // 6. Validation error: attempt to confirm without selecting a service
    await page.click('#btn-confirm-approval')
    await expect(page.locator('#modal-approval-error')).toBeVisible()
    await expect(page.locator('#modal-approval-error')).toContainText(
      'Please select a valid service desk before approving this operator.'
    )

    // 7. Admin selects the valid service and confirms approval
    await page.selectOption('#select-operator-service', serviceId)
    await page.click('#btn-confirm-approval')

    // 8. Success feedback banner appears and table updates atomically
    await expect(page.locator('#admin-success-banner')).toBeVisible()
    await expect(page.locator('#admin-success-banner')).toContainText(staffName)
    await expect(page.locator('#admin-success-banner')).toContainText(isolatedSvcName)

    await expect(opRow.getByText('Active').first()).toBeVisible()
    await expect(opRow.locator(`text=${isolatedSvcName}`)).toBeVisible()

    // 9. Admin logs out
    await page.click('#btn-logout')

    // 10. Newly approved operator logs in successfully
    await page.click('#btn-open-citizen-access')
    await page.click('#tab-login')
    await page.fill('#input-login-email', staffEmail)
    await page.fill('#input-login-password', staffPassword)
    await page.click('#btn-submit-login')

    // 11. Operator is routed to Operator Desk and access succeeds
    await expect(page.locator('#auth-user-badge')).toContainText(staffName)
    await expect(page.locator('#auth-role-badge')).toHaveText('OPERATOR')
    await expect(page.locator('#operator-role-indicator')).toContainText('Authorized (OPERATOR)')

    // Unassigned warning alert must NOT be present
    await expect(page.locator('#operator-unassigned-notice')).toHaveCount(0)

    // Assigned service title is visibly rendered at the top of Operator Desk
    await expect(page.locator(`text=${isolatedSvcName}`)).toBeVisible()
  })

  test('Scenario 17: Concurrent 401 API requests coalesce onto a single-flight refresh and retry once', async ({
    page,
  }) => {
    await page.goto('/simulation')
    // Authenticate as Admin so multiple concurrent dashboard calls run
    await page.click('#btn-open-citizen-access')
    await page.click('#tab-login')
    await page.fill('#input-login-email', 'admin@queless.gov.in')
    await page.fill('#input-login-password', 'queuelessbharat')
    await page.click('#btn-submit-login')
    await expect(page.locator('#auth-role-badge')).toHaveText('ADMIN')

    // Navigate to /control/team where users + summary requests fire concurrently on reload
    await page.getByRole('navigation', { name: 'Control Center navigation' }).getByRole('link', { name: /Staff/i }).click()
    await expect(page).toHaveURL(/\/control\/team$/)
    await expect(page.locator('tr', { hasText: 'admin@queless.gov.in' })).toBeVisible()

    let bootRefreshSeen = false
    let usersRejectedOnce = false
    let summaryRejectedOnce = false
    let postBootRefreshCount = 0
    let releaseBoth!: () => void
    const bothArrived = new Promise<void>((resolve) => {
      releaseBoth = resolve
    })
    let arrivedCount = 0
    const markArrived = () => {
      arrivedCount += 1
      if (arrivedCount >= 2) releaseBoth()
    }

    await page.route('**/api/v1/auth/refresh', async (route) => {
      if (!bootRefreshSeen) {
        bootRefreshSeen = true
      } else {
        postBootRefreshCount += 1
      }
      await route.continue()
    })

    await page.route('**/api/v1/auth/admin/users*', async (route) => {
      if (bootRefreshSeen && !usersRejectedOnce) {
        usersRejectedOnce = true
        markArrived()
        await Promise.race([bothArrived, new Promise((r) => setTimeout(r, 1500))])
        await route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: JSON.stringify({ detail: 'Access token expired' }),
        })
        return
      }
      await route.continue()
    })

    await page.route('**/api/v1/admin/directory/summary*', async (route) => {
      if (bootRefreshSeen && !summaryRejectedOnce) {
        summaryRejectedOnce = true
        markArrived()
        await Promise.race([bothArrived, new Promise((r) => setTimeout(r, 1500))])
        await route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: JSON.stringify({ detail: 'Access token expired' }),
        })
        return
      }
      await route.continue()
    })

    // Trigger reload so concurrent Control Center data loads hit 401 and coalesce into 1 refresh
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Team & Staff' })).toBeVisible()
    await expect(page.locator('tr', { hasText: 'admin@queless.gov.in' })).toBeVisible()
    expect(usersRejectedOnce).toBe(true)
    expect(summaryRejectedOnce).toBe(true)
    expect(postBootRefreshCount).toBe(1)
  })

  test('Scenario 18: Multi-tab session coordination avoids replay revocation and synchronizes logout', async ({
    context,
    page,
  }) => {
    await page.goto('/simulation')
    await loginAsCitizenHelper(page)

    const page2 = await context.newPage()
    await page2.goto('/')
    await expect(page2.locator('#auth-user-badge')).toContainText('Citizen Amit Sharma')

    // Simultaneous reload across both tabs coordinates via Web Lock + BroadcastChannel
    // without causing consumed-token replay revocation.
    await Promise.all([page.reload(), page2.reload()])
    await expect(page.locator('#auth-user-badge')).toContainText('Citizen Amit Sharma')
    await expect(page2.locator('#auth-user-badge')).toContainText('Citizen Amit Sharma')

    // Logging out in Tab 1 propagates cleanly to Tab 2
    await page.click('#btn-logout')
    await expect(page.locator('#btn-open-citizen-access')).toBeVisible()
    await expect(page2.locator('#btn-open-citizen-access')).toBeVisible()
    await expect(page2.locator('#auth-user-badge')).not.toBeVisible()
    await page2.close()
  })

  test('Scenario 19: Explicit session-expired state surfaces when refresh fails after login', async ({
    page,
  }) => {
    await page.goto('/simulation')
    await loginAsCitizenHelper(page)
    await expect(page.locator('#btn-check-queue')).toBeEnabled()

    // Force refresh rejection on expiry and trigger a 401 on an authenticated queue status check
    await page.route('**/api/v1/auth/refresh', async (route) => {
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ detail: 'Authentication session has been revoked.' }),
      })
    })
    await page.route('**/api/v1/services/*/queue-status', async (route) => {
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ detail: 'Session revoked' }),
      })
    })
    await page.click('#btn-check-queue')

    await expect(page.locator('#route-access-notice')).toBeVisible()
    await expect(page.locator('#route-access-notice')).toContainText('Your session has expired')
    await expect(page.locator('#auth-user-badge')).not.toBeVisible()
  })

  test('Scenario 20: Logout during in-flight refresh and delayed SESSION_UPDATED cannot resurrect session', async ({
    page,
  }) => {
    await page.goto('/simulation')
    await loginAsCitizenHelper(page)
    await expect(page.locator('#btn-check-queue')).toBeEnabled()

    let resolveInflightRefresh!: () => void
    const inflightRefreshHeld = new Promise<void>((resolve) => {
      resolveInflightRefresh = resolve
    })
    let notifyRefreshStarted!: () => void
    const refreshStarted = new Promise<void>((resolve) => {
      notifyRefreshStarted = resolve
    })

    await page.route('**/api/v1/services/*/queue-status', async (route) => {
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ detail: 'Expired token' }),
      })
    })

    await page.route('**/api/v1/auth/refresh', async (route) => {
      notifyRefreshStarted()
      await inflightRefreshHeld
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          access_token: 'delayed-resurrected-jwt',
          token_type: 'bearer',
          expires_in: 900,
          user: {
            id: '00000000-0000-0000-0000-000000000999',
            email: 'citizen@queless.gov.in',
            full_name: 'Citizen Amit Sharma',
            role: 'CITIZEN',
            is_active: true,
            assigned_service_id: null,
            created_at: new Date().toISOString(),
          },
        }),
      })
    })

    // Trigger 401 -> starts in-flight refresh
    await page.click('#btn-check-queue')
    await refreshStarted

    // User clicks logout BEFORE refresh returns
    await page.click('#btn-logout')
    await expect(page.locator('#btn-open-citizen-access')).toBeVisible()
    await expect(page.locator('#auth-user-badge')).not.toBeVisible()

    // Now delayed refresh 200 response arrives -> MUST NOT resurrect logged-out session
    resolveInflightRefresh()
    await page.waitForTimeout(150)
    await expect(page.locator('#auth-user-badge')).not.toBeVisible()
    await expect(page.locator('#btn-open-citizen-access')).toBeVisible()

    // Inject delayed cross-tab SESSION_UPDATED message from before logout -> MUST be ignored
    await page.evaluate(() => {
      const ch = new BroadcastChannel('queless_auth_sync')
      ch.postMessage({
        type: 'SESSION_UPDATED',
        token: 'stale-broadcast-token',
        expiresIn: 900,
        user: {
          id: '00000000-0000-0000-0000-000000000999',
          email: 'citizen@queless.gov.in',
          full_name: 'Citizen Amit Sharma',
          role: 'CITIZEN',
          is_active: true,
          created_at: new Date().toISOString(),
        },
        updatedAt: Date.now() - 10_000,
        source: 'refresh',
      })
      // Also test delayed sibling-tab refresh broadcast arriving with a timestamp AFTER logout
      ch.postMessage({
        type: 'SESSION_UPDATED',
        token: 'delayed-sibling-refresh-token',
        expiresIn: 900,
        user: {
          id: '00000000-0000-0000-0000-000000000999',
          email: 'citizen@queless.gov.in',
          full_name: 'Citizen Amit Sharma',
          role: 'CITIZEN',
          is_active: true,
          created_at: new Date().toISOString(),
        },
        updatedAt: Date.now() + 10_000,
        source: 'refresh',
      })
      ch.close()
    })
    await page.waitForTimeout(100)
    await expect(page.locator('#auth-user-badge')).not.toBeVisible()
  })

  test('Scenario 21: Account switching cannot replay in-flight request under new user credentials', async ({
    page,
  }) => {
    await page.goto('/simulation')
    let citizenToken = ''
    let adminTokenObserved = ''
    page.on('response', async (resp) => {
      if (resp.url().includes('/api/v1/auth/login') && resp.status() === 200) {
        const body = await resp.json().catch(() => null)
        if (body?.user?.role === 'CITIZEN') citizenToken = body.access_token
        if (body?.user?.role === 'ADMIN') adminTokenObserved = body.access_token
      }
    })

    await loginAsCitizenHelper(page)
    await expect(page.locator('#btn-check-queue')).toBeEnabled()
    expect(citizenToken).toBeTruthy()

    let releaseCitizenPoll!: () => void
    const citizenPollGate = new Promise<void>((resolve) => {
      releaseCitizenPoll = resolve
    })
    let notifyCitizenPollStarted!: () => void
    const citizenPollStarted = new Promise<void>((resolve) => {
      notifyCitizenPollStarted = resolve
    })

    const targetUrlAuthHeaders: string[] = []
    await page.route('**/api/v1/services/00000000-0000-0000-0000-000000000777/queue-status', async (route) => {
      targetUrlAuthHeaders.push(route.request().headers()['authorization'] || '')
      if (targetUrlAuthHeaders.length === 1) {
        notifyCitizenPollStarted()
        await citizenPollGate
        await route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: JSON.stringify({ detail: 'Expired citizen token' }),
        })
        return
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
    })

    // Fire request as Citizen A while response is held pending
    const inFlightCitizenReq = page.evaluate(async () => {
      const mod = await import('/src/api/auth.ts')
      return mod
        .authenticatedFetch('/api/v1/services/00000000-0000-0000-0000-000000000777/queue-status')
        .then((r) => r.status)
    })
    await citizenPollStarted

    // Switch account to Admin while Citizen A's request is in flight
    await page.click('#btn-logout')
    await page.click('#btn-open-citizen-access')
    await page.click('#tab-login')
    await page.fill('#input-login-email', 'admin@queless.gov.in')
    await page.fill('#input-login-password', 'queuelessbharat')
    await page.click('#btn-submit-login')
    await expect(page.locator('#auth-role-badge')).toHaveText('ADMIN')
    expect(adminTokenObserved).toBeTruthy()
    expect(adminTokenObserved).not.toBe(citizenToken)

    // Release Citizen A's held 401 response -> MUST NOT retry with Admin's token!
    releaseCitizenPoll()
    const statusSeen = await inFlightCitizenReq
    expect(statusSeen).toBe(401)
    expect(targetUrlAuthHeaders.length).toBe(1)
    expect(targetUrlAuthHeaders[0]).toBe(`Bearer ${citizenToken}`)
  })

  test('Scenario 22: Network interruption after server rotation triggers safe expiry without retry loops', async ({
    page,
    request,
  }) => {
    await page.goto('/simulation')
    await loginAsCitizenHelper(page)
    await expect(page.locator('#btn-check-queue')).toBeEnabled()

    let statusCallCount = 0
    await page.route('**/api/v1/services/*/queue-status', async (route) => {
      statusCallCount += 1
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ detail: 'Simulated expired JWT' }),
      })
    })

    let refreshAttempts = 0
    const refreshEvents: string[] = []
    let resolveFirstAbort!: () => void
    const firstRefreshAborted = new Promise<void>((resolve) => {
      resolveFirstAbort = resolve
    })

    await page.route('**/api/v1/auth/refresh', async (route) => {
      refreshAttempts += 1
      refreshEvents.push(`#${refreshAttempts} statusCallCount=${statusCallCount} url=${route.request().url()}`)
      if (refreshAttempts === 1) {
        // Send refresh via an isolated APIRequestContext (NOT route.fetch(), which
        // mutates the browser context's cookie jar with Set-Cookie) so the server
        // commits T1 -> T2 while the browser still holds pre-drop T1 after abort.
        const hdrs = route.request().headers()
        const ctxCookies = await page.context().cookies(route.request().url())
        const cookieHeader = ctxCookies.map((c) => `${c.name}=${c.value}`).join('; ')
        const csrfCookie = ctxCookies.find((c) => c.name === 'qb_csrf_token')
        const serverResp = await request.post(route.request().url(), {
          headers: {
            Origin: hdrs['origin'] || 'http://localhost:5173',
            ...(hdrs['x-csrf-token'] || csrfCookie
              ? { 'X-CSRF-Token': hdrs['x-csrf-token'] || csrfCookie!.value }
              : {}),
            ...(cookieHeader ? { Cookie: cookieHeader } : {}),
          },
        })
        expect(serverResp.status()).toBe(200)
        await route.abort('failed')
        resolveFirstAbort()
        return
      }
      await route.continue()
    })

    // First click hits 401 -> 1 refresh sent to backend -> aborted mid-wire cleanly (no infinite loop)
    await page.click('#btn-check-queue')
    await firstRefreshAborted
    // Wait deterministically for the first check-queue request cycle to settle
    await expect(page.locator('#btn-check-queue')).toBeEnabled()
    expect(refreshAttempts, `Refresh events after click 1: ${refreshEvents.join(' | ')}`).toBe(1)

    // Subsequent attempt sends pre-drop T1 -> real backend detects reuse (401) and expires cleanly without looping
    await page.click('#btn-check-queue')
    await expect(page.locator('#route-access-notice')).toBeVisible()
    await expect(page.locator('#route-access-notice')).toContainText('Your session has expired')
    expect(refreshAttempts, `Refresh events after click 2: ${refreshEvents.join(' | ')}`).toBe(2)
    expect(statusCallCount).toBe(2)
  })

  test('Scenario 23: Safe degradation when Web Locks and BroadcastChannel are unavailable', async ({
    page,
  }) => {
    const uncaughtErrors: string[] = []
    page.on('pageerror', (err) => uncaughtErrors.push(err.message))

    await page.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, 'locks', {
        value: undefined,
        configurable: true,
      })
      Object.defineProperty(window, 'BroadcastChannel', {
        value: undefined,
        configurable: true,
      })
    })

    await page.goto('/simulation')
    await loginAsCitizenHelper(page)
    await page.reload()
    await expect(page.locator('#auth-user-badge')).toContainText('Citizen Amit Sharma')
    await page.click('#btn-logout')
    await expect(page.locator('#btn-open-citizen-access')).toBeVisible()
    expect(uncaughtErrors).toEqual([])
  })

  test('Scenario 24: Server-revoked session fails restoration after page reload without ghost access', async ({
    page,
    request,
  }) => {
    await page.goto('/simulation')
    await page.click('#btn-open-citizen-access')
    await page.click('#tab-login')
    await page.fill('#input-login-email', 'operator@queless.gov.in')
    await page.fill('#input-login-password', 'queuelessbharat')
    await page.click('#btn-submit-login')
    await expect(page.locator('#auth-role-badge')).toHaveText('OPERATOR')
    await expect(page.locator('#operator-role-indicator')).toBeVisible()

    // Extract browser cookies and revoke the session directly against backend DB
    const cookies = await page.context().cookies()
    const csrfCookie = cookies.find((c) => c.name === 'qb_csrf_token')
    const refreshCookie = cookies.find((c) => c.name === 'qb_refresh_token')
    expect(csrfCookie?.value).toBeTruthy()
    expect(refreshCookie?.value).toBeTruthy()

    const revokeResp = await request.post(`${BACKEND_URL}/api/v1/auth/logout`, {
      headers: {
        Origin: new URL(page.url()).origin,
        'X-CSRF-Token': csrfCookie!.value,
        Cookie: `qb_csrf_token=${csrfCookie!.value}; qb_refresh_token=${refreshCookie!.value}`,
      },
    })
    expect(revokeResp.status()).toBe(200)

    // Reload browser -> /auth/refresh sees revoked session -> clears state & prevents workspace access
    const refreshReload = page.waitForResponse(
      (resp) => resp.url().includes('/api/v1/auth/refresh') && resp.status() === 401
    )
    await page.reload()
    await refreshReload

    await expect(page.locator('#btn-open-citizen-access')).toBeVisible()
    await expect(page.locator('#auth-user-badge')).not.toBeVisible()
    await expect(page.locator('#operator-role-indicator')).not.toBeVisible()
  })
})
