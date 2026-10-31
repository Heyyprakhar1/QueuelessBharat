import { expect, test } from '@playwright/test'

const BACKEND_URL = 'http://localhost:8001'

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
  const opPass = 'queuelessbharat'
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
    await page.goto('/')
    await page.evaluate(() => localStorage.clear())
    await page.reload()
  })

  test('Regression: Logged-out header displays Citizen Access and omits standalone Staff Portal button', async ({
    page,
  }) => {
    await page.goto('/')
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
    await page.goto('/')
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

    // Verify localStorage has access token
    const token = await page.evaluate(() => localStorage.getItem('queless_access_token'))
    expect(token).toBeTruthy()
  })

  test('Scenario 1b: Google Citizen Sign-in provides verified token and retires legacy bypass', async ({
    page,
    request,
  }) => {
    await page.goto('/')
    await expect(page.locator('#btn-open-citizen-access')).toBeVisible()

    // 1. Verify signed-out Token Desk state
    await expect(page.locator('#token-desk-signed-out')).toBeVisible()
    await expect(page.getByText('Verified Citizen Access Required')).toBeVisible()
    await expect(page.locator('#btn-desk-signin')).toBeVisible()

    // 2. Open citizen access modal
    await page.click('#btn-open-citizen-access')
    await expect(page.getByText('Verified Citizen Entry')).toBeVisible()
    await expect(page.locator('#btn-google-signin-fallback')).toBeVisible()

    // 3. Mock Google OAuth endpoint and trigger simulated Google sign-in
    await page.route('**/api/v1/auth/google', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          access_token: 'mock-google-citizen-access-token',
          token_type: 'bearer',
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

    // 4. Verify citizen identity and role in UI
    await expect(page.locator('#auth-user-badge')).toContainText('Google Citizen Verified')
    await expect(page.locator('#auth-role-badge')).toHaveText('CITIZEN')
    await expect(page.locator('#desk-verified-identity')).toContainText('Google Citizen Verified')

    const token = await page.evaluate(() => localStorage.getItem('queless_access_token'))
    expect(token).toBe('mock-google-citizen-access-token')

    // 5. Verify legacy citizen-access endpoint is permanently retired (HTTP 410)
    const retiredResp = await request.post(`${BACKEND_URL}/api/v1/auth/citizen-access`, {
      data: { full_name: 'Bypass Attempt', email: 'bypass@example.com' },
    })
    expect(retiredResp.status()).toBe(410)
  })

  test('Scenario 2: Invalid login credentials display browser-visible error', async ({
    page,
  }) => {
    await page.goto('/')
    await page.click('#btn-open-citizen-access')
    await page.click('#tab-login')

    await page.fill('#input-login-email', 'citizen@queless.gov.in')
    await page.fill('#input-login-password', 'WrongPassword123!')
    await page.click('#btn-submit-login')

    // Error banner should appear
    await expect(page.locator('#auth-error-msg')).toBeVisible()
    await expect(page.locator('#auth-error-msg')).toContainText('Invalid email or password')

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

    await page.goto('/')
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

    await page.goto('/')
    await loginAsCitizenHelper(page)

    await page.selectOption('#facility-service', { value: serviceId })
    await page.click('#btn-join-queue')
    await expect(page.getByText('WAITING IN LINE', { exact: true })).toBeVisible()

    // Verify staff-only counter controls are not exposed to ordinary citizen accounts
    await expect(page.locator('#operator-role-indicator')).not.toBeVisible()
    await expect(page.locator('#btn-operator-start')).not.toBeVisible()
    await expect(page.locator('#btn-operator-complete')).not.toBeVisible()

    // Verify direct API call by Citizen is rejected with 403 Forbidden by backend RBAC
    const token = await page.evaluate(() => localStorage.getItem('queless_access_token'))
    const sessionId = await page.evaluate(() => localStorage.getItem('queless_active_session_id'))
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
    await page.goto('/')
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
    await page.goto('/')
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
      'You are not authorized to view this queue session'
    )
  })

  test('Scenario 7: Logout clears session and removes authenticated access', async ({
    page,
  }) => {
    await page.goto('/')
    await loginAsCitizenHelper(page)
    await expect(page.locator('#auth-user-badge')).toBeVisible()

    // Click logout
    await page.click('#btn-logout')

    // Badges disappear
    await expect(page.locator('#auth-user-badge')).not.toBeVisible()
    await expect(page.locator('#auth-role-badge')).not.toBeVisible()
    await expect(page.locator('#btn-open-citizen-access')).toBeVisible()
    await expect(page.locator('#btn-open-auth')).toHaveCount(0)

    // LocalStorage keys removed
    const token = await page.evaluate(() => localStorage.getItem('queless_access_token'))
    const user = await page.evaluate(() => localStorage.getItem('queless_auth_user'))
    expect(token).toBeNull()
    expect(user).toBeNull()
  })

  test('Scenario 8: Page refresh preserves auth state and identity from localStorage', async ({
    page,
  }) => {
    await page.goto('/')
    await loginAsCitizenHelper(page)
    await expect(page.locator('#auth-user-badge')).toContainText('Citizen Amit Sharma')
    await expect(page.locator('#auth-role-badge')).toHaveText('CITIZEN')

    // Reload page
    await page.reload()

    // Verify auth persists across refresh
    await expect(page.locator('#auth-user-badge')).toContainText('Citizen Amit Sharma')
    await expect(page.locator('#auth-role-badge')).toHaveText('CITIZEN')
    await expect(page.locator('#btn-logout')).toBeVisible()
  })

  test('Scenario 9: Corrupted or expired JWT token is cleared gracefully without app crash', async ({
    page,
  }) => {
    await page.goto('/')

    // Inject invalid JWT token into localStorage
    await page.evaluate(() => {
      localStorage.setItem('queless_access_token', 'invalid.corrupted.jwt.token')
      localStorage.setItem(
        'queless_auth_user',
        JSON.stringify({ full_name: 'Ghost User', role: 'CITIZEN' })
      )
    })

    // Reload page -> /me endpoint fails with 401
    await page.reload()

    // App should clear the bad token and show unauthenticated interface
    await expect(page.locator('#btn-open-citizen-access')).toBeVisible()
    await expect(page.locator('#btn-open-auth')).toHaveCount(0)
    await expect(page.locator('#auth-user-badge')).not.toBeVisible()

    const token = await page.evaluate(() => localStorage.getItem('queless_access_token'))
    expect(token).toBeNull()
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
    await page.goto('/')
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

    // 5. Citizen logs back in, and loads their completed ticket
    await page.click('#btn-logout')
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
    await page.goto('/')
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

    await page.goto('/')
    await page.click('#btn-open-citizen-access')
    await expect(page.getByText('Google Sign-In Configuration Required')).toBeVisible()
    await expect(
      page.getByText('Google OAuth Client ID is not configured on this environment')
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

    await page.goto('/')
    await page.click('#btn-open-citizen-access')
    await expect(page.getByText('Google Sign-In Configuration Required')).toBeVisible()
    await expect(
      page.getByText('Google OAuth Client ID is not configured on this environment')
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
    await expect(page.getByRole('heading', { name: 'System Administrator Workspace' })).toBeVisible()

    await page.goto('/#operator')
    await expect(page.locator('#operator-role-indicator')).toBeVisible()
  })

  test('Scenario 15: No duplicate token rendering and clean operator login without citizen token', async ({
    page,
  }) => {
    await page.goto('/')
    // In citizen view on default tab, exactly one token desk exists in DOM (Column 3)
    await expect(page.locator('#citizen-token-desk-section')).toHaveCount(1)

    // Switch to myTokens tab: exactly one token desk exists in DOM (Column 2)
    await page.click('button:has-text("My Tokens")')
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
    await page.goto('/')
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
    const customOpPass = 'queuelessbharat'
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
    const staffPassword = 'queuelessbharat'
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
    await expect(page.getByText('Request Submitted', { exact: true })).toBeVisible()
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

    // Switch to Admin Workspace if not already active
    if (await page.locator('#tab-view-staff').isVisible()) {
      await page.click('#tab-view-staff')
    }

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
})
