import { expect, test } from '@playwright/test'

const BACKEND_URL = process.env.E2E_BACKEND_URL || 'http://127.0.0.1:8001'

interface Fixture {
  suffix: string
  adminEmail: string
  adminPass: string
  adminToken: string
  mgrAEmail: string
  mgrAPass: string
  opA1Email: string
  opA1Pass: string
  opA2Email: string
  opA2Pass: string
  opBEmail: string
  opBPass: string
  facAId: string
  facAName: string
  facBId: string
  facBName: string
  svcA1Id: string
  svcA2Id: string
  svcB1Id: string
  ctrA1Id: string
  ctrA2Id: string
  ctrA3Id: string
  simFacId: string
  simFacName: string
}

async function apiJson(
  request: any,
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  token: string,
  data?: unknown
) {
  const resp = await request.fetch(`${BACKEND_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    data,
  })
  const text = await resp.text()
  let body: any = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = text
  }
  return { status: resp.status(), body }
}

async function uiLogin(page: any, email: string, password: string) {
  await page.goto('/auth')
  await page.fill('#auth-page-email', email)
  await page.fill('#auth-page-password', password)
  await page.locator('form button[type="submit"]').click()
}

test.describe('Phase 2E — Wayfinder Partner Portal & Control Center Partnerships', () => {
  let fx: Fixture

  test.beforeAll(async ({ request }) => {
    const suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
    const pass = 'Pass@2eTest!'

    const adminLogin = await request.post(`${BACKEND_URL}/api/v1/auth/login`, {
      data: { email: 'admin@queless.gov.in', password: 'queuelessbharat' },
    })
    expect(adminLogin.status()).toBe(200)
    const adminToken = (await adminLogin.json()).access_token

    // Create strictly fictional non-simulated facilities (never touch real named facilities)
    const facARes = await apiJson(request, 'POST', '/api/v1/admin/directory/facilities', adminToken, {
      name: `Fictional Test Civic A ${suffix}`,
      category: 'public_service_centre',
      address: '101 Fictional Lane',
      city: 'Testville',
      state: 'TestState',
      ownership_type: 'government',
      data_provenance: 'unverified',
    })
    expect(facARes.status).toBe(201)
    const facAId = facARes.body.id
    const facAName = facARes.body.name

    const facBRes = await apiJson(request, 'POST', '/api/v1/admin/directory/facilities', adminToken, {
      name: `Fictional Test Civic B ${suffix}`,
      category: 'public_service_centre',
      address: '202 Other Lane',
      city: 'Testville',
      state: 'TestState',
      ownership_type: 'government',
      data_provenance: 'unverified',
    })
    expect(facBRes.status).toBe(201)
    const facBId = facBRes.body.id
    const facBName = facBRes.body.name

    const simFacRes = await apiJson(request, 'POST', '/api/v1/admin/directory/facilities', adminToken, {
      name: `Fictional Sim Lab ${suffix}`,
      category: 'diagnostic_centre',
      address: '999 Sandbox Way',
      city: 'SimCity',
      state: 'SimState',
      ownership_type: 'private',
      data_provenance: 'simulated',
    })
    expect(simFacRes.status).toBe(201)
    const simFacId = simFacRes.body.id
    const simFacName = simFacRes.body.name

    // Create services
    const svcA1Res = await apiJson(
      request,
      'POST',
      `/api/v1/admin/directory/facilities/${facAId}/services`,
      adminToken,
      { name: 'Intake Desk', description: 'Fictional primary intake', data_provenance: 'unverified' }
    )
    expect(svcA1Res.status).toBe(201)
    const svcA1Id = svcA1Res.body.id

    const svcA2Res = await apiJson(
      request,
      'POST',
      `/api/v1/admin/directory/facilities/${facAId}/services`,
      adminToken,
      { name: 'Records Window', description: 'Fictional secondary window', data_provenance: 'unverified' }
    )
    expect(svcA2Res.status).toBe(201)
    const svcA2Id = svcA2Res.body.id

    const svcB1Res = await apiJson(
      request,
      'POST',
      `/api/v1/admin/directory/facilities/${facBId}/services`,
      adminToken,
      { name: 'Permits B', data_provenance: 'unverified' }
    )
    expect(svcB1Res.status).toBe(201)
    const svcB1Id = svcB1Res.body.id

    // Mark services operationally available and set token prefix
    expect(
      (
        await apiJson(request, 'PATCH', `/api/v1/operations/services/${svcA1Id}/availability`, adminToken, {
          availability_status: 'available',
        })
      ).status
    ).toBe(200)
    expect(
      (
        await apiJson(request, 'PATCH', `/api/v1/operations/services/${svcA1Id}/settings`, adminToken, {
          token_prefix: 'INT',
        })
      ).status
    ).toBe(200)
    expect(
      (
        await apiJson(request, 'PATCH', `/api/v1/operations/services/${svcA2Id}/availability`, adminToken, {
          availability_status: 'available',
        })
      ).status
    ).toBe(200)

    // Create counters
    const c1 = await apiJson(request, 'POST', '/api/v1/counters', adminToken, {
      service_id: svcA1Id,
      name: 'Window 1',
      status: 'active',
    })
    const c2 = await apiJson(request, 'POST', '/api/v1/counters', adminToken, {
      service_id: svcA1Id,
      name: 'Window 2',
      status: 'active',
    })
    const c3 = await apiJson(request, 'POST', '/api/v1/counters', adminToken, {
      service_id: svcA2Id,
      name: 'Records 1',
      status: 'active',
    })
    expect(c1.status).toBe(201)
    expect(c2.status).toBe(201)
    expect(c3.status).toBe(201)

    // Create staff users
    const mgrAEmail = `mgr.2e.${suffix}@example.org`
    const opA1Email = `op.a1.${suffix}@example.org`
    const opA2Email = `op.a2.${suffix}@example.org`
    const opBEmail = `op.b.${suffix}@example.org`

    const mkUser = async (email: string, fullName: string, assignedServiceId?: string) => {
      const r = await apiJson(request, 'POST', '/api/v1/auth/admin/users', adminToken, {
        email,
        password: pass,
        full_name: fullName,
        role: 'OPERATOR',
        assigned_service_id: assignedServiceId || null,
      })
      expect(r.status).toBe(201)
      return r.body.id as string
    }

    const mgrAId = await mkUser(mgrAEmail, 'Manager Alpha')
    const opA1Id = await mkUser(opA1Email, 'Operator One', svcA1Id)
    const opA2Id = await mkUser(opA2Email, 'Operator Two', svcA1Id)
    const opBId = await mkUser(opBEmail, 'Operator Beta', svcB1Id)

    // Grant facility memberships
    const fmMgr = await apiJson(request, 'POST', `/api/v1/facilities/${facAId}/memberships`, adminToken, {
      user_id: mgrAId,
      facility_role: 'FACILITY_MANAGER',
    })
    const fmOp1 = await apiJson(request, 'POST', `/api/v1/facilities/${facAId}/memberships`, adminToken, {
      user_id: opA1Id,
      facility_role: 'OPERATOR',
      assigned_service_id: svcA1Id,
    })
    const fmOp2 = await apiJson(request, 'POST', `/api/v1/facilities/${facAId}/memberships`, adminToken, {
      user_id: opA2Id,
      facility_role: 'OPERATOR',
      assigned_service_id: svcA1Id,
    })
    const fmOpB = await apiJson(request, 'POST', `/api/v1/facilities/${facBId}/memberships`, adminToken, {
      user_id: opBId,
      facility_role: 'OPERATOR',
      assigned_service_id: svcB1Id,
    })
    expect(fmMgr.status).toBe(201)
    expect(fmOp1.status).toBe(201)
    expect(fmOp2.status).toBe(201)
    expect(fmOpB.status).toBe(201)

    // Assign Operator One -> Window 1, Operator Two -> Window 2
    expect(
      (
        await apiJson(request, 'POST', `/api/v1/facilities/${facAId}/counter-assignments`, adminToken, {
          counter_id: c1.body.id,
          facility_membership_id: fmOp1.body.id,
        })
      ).status
    ).toBe(201)
    expect(
      (
        await apiJson(request, 'POST', `/api/v1/facilities/${facAId}/counter-assignments`, adminToken, {
          counter_id: c2.body.id,
          facility_membership_id: fmOp2.body.id,
        })
      ).status
    ).toBe(201)

    fx = {
      suffix,
      adminEmail: 'admin@queless.gov.in',
      adminPass: 'queuelessbharat',
      adminToken,
      mgrAEmail,
      mgrAPass: pass,
      opA1Email,
      opA1Pass: pass,
      opA2Email,
      opA2Pass: pass,
      opBEmail,
      opBPass: pass,
      facAId,
      facAName,
      facBId,
      facBName,
      svcA1Id,
      svcA2Id,
      svcB1Id,
      ctrA1Id: c1.body.id,
      ctrA2Id: c2.body.id,
      ctrA3Id: c3.body.id,
      simFacId,
      simFacName,
    }
  })

  test('Control Center Partnerships workflow: create app, verify rep, approve, readiness, activate, suspend, terminate', async ({
    page,
  }) => {
    await uiLogin(page, fx.adminEmail, fx.adminPass)
    await expect(page).toHaveURL(/\/control/)

    await page.goto(`/control/partnerships?facility=${fx.facAId}`)
    await expect(page.getByRole('heading', { name: /Partnerships & Onboarding/i })).toBeVisible()
    await expect(page.getByRole('heading', { name: fx.facAName })).toBeVisible()

    // Create application via modal
    await page.click('#btn-new-partnership-app')
    await page.fill('#app-rep-name', 'Test Authorized Rep')
    await page.fill('#app-work-email', `rep.${fx.suffix}@example.org`)
    await page.fill('#app-evidence', 'LETTER-REF-2026-01')
    await page.locator('form button[type="submit"]').click()

    await expect(page.getByText('Test Authorized Rep').first()).toBeVisible()
    await expect(page.getByText('Rep unverified').first()).toBeVisible()

    // Verify representative (separate from directory verification)
    await page.getByRole('button', { name: 'Verify representative' }).click()
    await page.fill('#verify-note', 'Verified via fictional test letter')
    await page.getByRole('button', { name: 'Confirm verification' }).click()
    await expect(page.getByText('Rep verified').first()).toBeVisible()

    // Approve application via confirmation dialog
    await page.getByRole('button', { name: 'Approve application' }).click()
    await page.click('#btn-confirm-app-status')
    await expect(page.getByText('Application: Approved')).toBeVisible()

    // Transition: unpartnered -> partner_requested -> onboarding -> active_partner
    await page.click('#btn-transition-partner_requested')
    await page.fill('#transition-reason', 'Test request recorded')
    await page.click('#btn-confirm-partnership-transition')
    await expect(page.locator('#btn-transition-onboarding')).toBeVisible()

    await page.click('#btn-transition-onboarding')
    await page.fill('#transition-reason', 'Test onboarding started')
    await page.click('#btn-confirm-partnership-transition')
    await expect(page.locator('#btn-transition-active_partner')).toBeVisible()

    // Verify facB in onboarding with incomplete readiness disables activation & explains blockers
    await page.goto(`/control/partnerships?facility=${fx.facBId}`)
    await expect(page.locator('#btn-transition-partner_requested')).toBeVisible()
    await page.click('#btn-new-partnership-app')
    await page.fill('#app-rep-name', 'Test Blocked Rep')
    await page.fill('#app-work-email', `blocked.${fx.suffix}@example.org`)
    await page.fill('#app-evidence', 'LETTER-REF-BLOCKED')
    await page.locator('form button[type="submit"]').click()
    await expect(page.getByText('Test Blocked Rep').first()).toBeVisible()
    await page.getByRole('button', { name: 'Verify representative' }).click()
    await page.getByRole('button', { name: 'Confirm verification' }).click()
    await expect(page.getByText('Rep verified').first()).toBeVisible()
    await page.getByRole('button', { name: 'Approve application' }).click()
    await page.click('#btn-confirm-app-status')
    await expect(page.getByText('Application: Approved')).toBeVisible()
    await page.click('#btn-transition-partner_requested')
    await page.click('#btn-confirm-partnership-transition')
    await expect(page.locator('#btn-transition-onboarding')).toBeVisible()
    await page.click('#btn-transition-onboarding')
    await page.click('#btn-confirm-partnership-transition')
    await expect(page.locator('#btn-transition-active_partner')).toBeDisabled()
    await expect(page.locator('#activation-blocked-summary')).toBeVisible()
    await expect(page.locator('#activation-blocked-summary')).toContainText(/Activation disabled until/i)

    // Return to facA where readiness passes and verify activation succeeds
    await page.goto(`/control/partnerships?facility=${fx.facAId}`)
    await expect(page.getByText('Ready for activation')).toBeVisible()
    await expect(page.locator('#btn-transition-active_partner')).toBeEnabled()
    await page.click('#btn-transition-active_partner')
    await page.fill('#transition-reason', 'Activated solely for isolated E2E test')
    await page.click('#btn-confirm-partnership-transition')
    await expect(page.locator('#btn-transition-suspended')).toBeVisible()

    // Also verify UAT Improvement #1: Facility Detail Review source links keep simulated scope
    await page.goto(`/control/directory/facilities/${fx.simFacId}`)
    const reviewLink = page.getByRole('link', { name: 'Review source' }).first()
    await expect(reviewLink).toHaveAttribute('href', /scope=simulated/)
  })

  test('Operator vs Manager navigation, unauthorized routes, and cross-facility isolation', async ({
    page,
    request,
  }) => {
    // Operator login
    await uiLogin(page, fx.opA1Email, fx.opA1Pass)
    await expect(page).toHaveURL(/\/partner$/)
    await expect(page.locator('[data-testid="partner-scoped-role-label"]')).toHaveText('Operator')

    // Operator sees Operations + Counters, NOT Services/Staff/Settings
    const nav = page.getByRole('navigation', { name: 'Partner Portal navigation' })
    await expect(nav.getByRole('link', { name: 'Overview' })).toBeVisible()
    await expect(nav.getByRole('link', { name: 'Live Queue' })).toBeVisible()
    await expect(nav.getByRole('link', { name: 'Walk-in' })).toBeVisible()
    await expect(nav.getByRole('link', { name: 'Counters' })).toBeVisible()
    await expect(nav.getByRole('link', { name: 'Services' })).toHaveCount(0)
    await expect(nav.getByRole('link', { name: 'Staff' })).toHaveCount(0)
    await expect(nav.getByRole('link', { name: 'Settings' })).toHaveCount(0)

    // Operator blocked from manager-only routes
    await page.goto('/partner/services')
    await expect(page.getByRole('alert')).toContainText('Facility manager')
    await page.goto('/partner/staff')
    await expect(page.getByRole('alert')).toContainText('Facility manager')
    await page.goto('/partner/settings')
    await expect(page.getByRole('alert')).toContainText('Facility manager')

    // Operator blocked from Control Center
    await page.goto('/control/partnerships')
    await expect(page.getByText(/Administrator credentials required/i)).toBeVisible()

    // Sign out & sign in as FACILITY_MANAGER
    await page.goto('/partner')
    await page.click('#btn-logout')
    await uiLogin(page, fx.mgrAEmail, fx.mgrAPass)
    await expect(page).toHaveURL(/\/partner$/)
    await expect(page.locator('[data-testid="partner-scoped-role-label"]')).toHaveText(
      'Facility Manager'
    )
    await expect(nav.getByRole('link', { name: 'Services' })).toBeVisible()
    await expect(nav.getByRole('link', { name: 'Staff' })).toBeVisible()
    await expect(nav.getByRole('link', { name: 'Settings' })).toBeVisible()

    // Manager CANNOT access Control Center
    await page.goto('/control/partnerships')
    await expect(page.getByText(/Administrator credentials required/i)).toBeVisible()

    // Cross-facility API check: Manager A cannot read Facility B
    const mgrLogin = await request.post(`${BACKEND_URL}/api/v1/auth/login`, {
      data: { email: fx.mgrAEmail, password: fx.mgrAPass },
    })
    const mgrToken = (await mgrLogin.json()).access_token
    const cross = await apiJson(
      request,
      'GET',
      `/api/v1/operations/facilities/${fx.facBId}/summary`,
      mgrToken
    )
    expect(cross.status).toBe(403)
  })

  test('Live Queue stable token flow: walk-in, call next, recall, no-show confirm, start, complete (no legacy bypass)', async ({
    page,
  }) => {
    await uiLogin(page, fx.opA1Email, fx.opA1Pass)
    await expect(page).toHaveURL(/\/partner$/)

    // Issue two walk-in tokens
    await page.goto('/partner/walk-in')
    await page.fill('#walkin-label-input', 'Guest Alpha')
    await page.click('#btn-walkin-submit')
    const tok1 = (await page.locator('[data-testid="walkin-issued-token"]').innerText()).trim()
    expect(tok1).toMatch(/^INT-\d+$/)

    await page.getByRole('button', { name: 'Register another' }).click()
    await page.fill('#walkin-label-input', 'Guest Beta')
    await page.click('#btn-walkin-submit')
    const tok2 = (await page.locator('[data-testid="walkin-issued-token"]').innerText()).trim()
    expect(tok2).not.toBe(tok1)

    // Go to Live Queue — real operational service must NOT expose direct WAITING->IN_SERVICE button
    await page.goto('/partner/queue')
    await expect(page.locator('#btn-operator-call-next')).toBeEnabled()
    await expect(page.locator('#btn-operator-start')).toHaveCount(0)

    // Call next -> tok1 CALLED
    await page.click('#btn-operator-call-next')
    await expect(page.locator('[data-testid="active-token-code"]')).toHaveText(tok1)

    // Recall tok1 -> back to WAITING
    await page.click('#btn-operator-recall')
    await expect(page.locator('[data-testid="active-token-code"]')).toHaveCount(0)

    // Call next again -> tok1 CALLED, then mark NO_SHOW with confirmation dialog naming tok1
    await page.click('#btn-operator-call-next')
    await expect(page.locator('[data-testid="active-token-code"]')).toHaveText(tok1)
    await page.click('#btn-operator-no-show')
    await expect(page.locator('#operator-no-show-dialog-title')).toContainText(tok1)
    await page.click('#btn-confirm-operator-no-show')
    await expect(page.locator('[data-testid="active-token-code"]')).toHaveCount(0)

    // Stable token ID invariant: tok2 stays tok2 and is now Pos #1
    const waiting = page.locator('#operator-waiting-queue-list')
    await expect(waiting).toContainText(tok2)
    await expect(waiting).toContainText('Pos #1')

    // Call next -> tok2 -> Start -> Complete
    await page.click('#btn-operator-call-next')
    await expect(page.locator('[data-testid="active-token-code"]')).toHaveText(tok2)
    await page.click('#btn-operator-start')
    await expect(page.getByText('COUNTER ACTIVE: IN SERVICE')).toBeVisible()
    await page.click('#btn-operator-complete')
    await expect(page.getByText('No active participant currently seated at this desk')).toBeVisible()
  })

  test('Manager counters, handoff, services pause/resume, prefix, staff & advisory settings', async ({
    page,
    request,
  }) => {
    await uiLogin(page, fx.mgrAEmail, fx.mgrAPass)
    await expect(page).toHaveURL(/\/partner$/)

    // Pause Intake Desk service & verify walk-in blocks admission
    await page.goto('/partner/services')
    const intakeRow = page.locator('tr', { hasText: 'Intake Desk' })
    await intakeRow.getByRole('button', { name: 'Pause intake' }).click()
    await expect(intakeRow.getByText('Paused')).toBeVisible()

    await page.goto('/partner/walk-in')
    await expect(page.getByText('New admission blocked')).toBeVisible()
    await expect(page.locator('#btn-walkin-submit')).toBeDisabled()

    // Resume service & update future-only prefix via compact overflow ActionMenu
    await page.goto('/partner/services')
    await intakeRow.getByRole('button', { name: 'Resume intake' }).click()
    await expect(intakeRow.getByText('Available')).toBeVisible()
    await intakeRow.getByRole('button', { name: 'More actions for Intake Desk' }).click()
    await page.getByRole('menuitem', { name: /Configure token prefix/i }).click()
    await page.fill('#svc-prefix-input', 'IN2')
    await page.getByRole('button', { name: 'Save prefix' }).click()
    await expect(intakeRow.getByText('IN2')).toBeVisible()

    // Counters compact actions: pause/resume + keyboard Escape on ActionMenu + focus restore
    await page.goto('/partner/counters')
    const win2Row = page.locator('tr', { hasText: 'Window 2' })
    await win2Row.getByRole('button', { name: 'Pause' }).click()
    await expect(win2Row.getByText('Paused')).toBeVisible()
    await win2Row.getByRole('button', { name: 'Resume' }).click()
    await expect(win2Row.getByText('Active', { exact: true })).toBeVisible()
    const win2MenuBtn = win2Row.getByRole('button', { name: 'More actions for Window 2' })
    await win2MenuBtn.click()
    await expect(page.getByRole('menu')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)
    await expect(win2MenuBtn).toBeFocused()

    // Verify Records Window shows capacity warning in Walk-in when its only counter is paused
    await page.goto('/partner/counters')
    const recRow = page.locator('tr', { hasText: 'Records 1' })
    await recRow.getByRole('button', { name: 'More actions for Records 1' }).click()
    await page.getByRole('menuitem', { name: /Pause counter/i }).click()
    await expect(recRow.getByText('Paused')).toBeVisible()
    await page.goto('/partner/walk-in')
    await page.selectOption('#walkin-service-select', fx.svcA2Id)
    await expect(page.locator('#walkin-capacity-warning')).toBeVisible()
    await expect(page.locator('#walkin-capacity-warning')).toContainText(/No usable staffed counter/i)

    // Staff roster shows scoped facility members & disables other-assigned counters in dropdown
    await page.goto('/partner/staff')
    await expect(page.getByText('Operator One')).toBeVisible()
    await expect(page.getByText('Operator Two')).toBeVisible()
    const op1Row = page.locator('tr', { hasText: 'Operator One' })
    await op1Row.getByRole('button', { name: 'Manage' }).click()
    const counterOptions = page.locator('#edit-member-counter option')
    const win2Opt = counterOptions.filter({ hasText: 'Window 2' })
    await expect(win2Opt).toHaveCount(1)
    await expect(win2Opt).toBeDisabled()
    await expect(win2Opt).toContainText(/Operator Two|assigned/i)
    await page.getByRole('button', { name: 'Cancel' }).click()

    // Settings shows advisory-only notice & saves timezone/grace period
    await page.goto('/partner/settings')
    await expect(page.getByText(/No automatic no-show timer/i)).toBeVisible()
    await page.fill('#settings-advisory-noshow', '10')
    await page.fill('#settings-support-contact', 'ops-test@example.org')
    await page.click('#btn-save-facility-settings')
    await expect(page.getByText(/Operational settings saved/i)).toBeVisible()

    // Verify Rate-Limited (429 Retry-After) banner disables mutations honestly
    await page.route('**/api/v1/queue/services/*/desk', (route) =>
      route.fulfill({
        status: 429,
        headers: {
          'Retry-After': '10',
          'Access-Control-Expose-Headers': 'Retry-After',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ detail: 'Rate limit exceeded' }),
      })
    )
    await page.goto('/partner/queue')
    await expect(page.getByText(/Rate limit reached/i)).toBeVisible()
    await expect(page.locator('#btn-operator-call-next')).toBeDisabled()
    await page.unroute('**/api/v1/queue/services/*/desk')

    // Cleanly suspend & terminate our fictional test facility so no stray active partner remains
    const susp = await apiJson(
      request,
      'POST',
      `/api/v1/admin/partnerships/facilities/${fx.facAId}/transition`,
      fx.adminToken,
      { target_status: 'suspended', reason: 'End of isolated E2E test' }
    )
    expect(susp.status).toBe(200)
    const term = await apiJson(
      request,
      'POST',
      `/api/v1/admin/partnerships/facilities/${fx.facAId}/transition`,
      fx.adminToken,
      { target_status: 'unpartnered', reason: 'Cleanup isolated E2E test' }
    )
    expect(term.status).toBe(200)
  })
})
