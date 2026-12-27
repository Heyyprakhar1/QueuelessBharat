import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'

const BACKEND_URL = process.env.E2E_BACKEND_URL || 'http://127.0.0.1:8001'
const SCREENSHOT_DIR = process.env.QB_SCREENSHOT_DIR || ''

interface Fixture2F4 {
  adminToken: string
  mgrEmail: string
  mgrPass: string
  opEmail: string
  opPass: string
  blockedFacId: string
  simFacId: string
  simFacName: string
  simSvcId: string
  simCtr1Id: string
  simCtr2Id: string
  liveFacId: string
  liveFacName: string
  liveSvcId: string
  liveCtr1Id: string
  liveCtr2Id: string
  emptyLiveFacId: string
}

async function apiJson(
  request: any,
  method: 'GET' | 'POST' | 'PATCH',
  apiPath: string,
  token: string,
  data?: unknown
) {
  const resp = await request.fetch(`${BACKEND_URL}${apiPath}`, {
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
  await page.waitForURL((url: URL) => !url.pathname.startsWith('/auth'), { timeout: 15000 })
}

async function saveShot(page: any, filename: string) {
  if (!SCREENSHOT_DIR) return
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true })
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, filename), fullPage: true })
}

async function activateLiveFictionalFacility(
  request: any,
  adminToken: string,
  facId: string,
  name: string,
  svcId: string
) {
  const appRes = await apiJson(
    request,
    'POST',
    '/api/v1/admin/partnerships/applications',
    adminToken,
    {
      location_id: facId,
      official_facility_name: name,
      representative_name: 'Demo Director',
      work_email: `director-${facId.slice(0, 8)}@example.org`,
      evidence_reference: 'Disposable test fixture only',
    }
  )
  expect(appRes.status).toBe(201)

  const verRes = await apiJson(
    request,
    'POST',
    `/api/v1/admin/partnerships/applications/${appRes.body.id}/verify-representative`,
    adminToken,
    { evidence_reference: 'Disposable test ref', note: 'Disposable test fixture verification' }
  )
  expect(verRes.status).toBe(200)

  const reviewRes = await apiJson(
    request,
    'PATCH',
    `/api/v1/admin/partnerships/applications/${appRes.body.id}/status`,
    adminToken,
    { status: 'approved', note: 'Disposable test fixture approval' }
  )
  expect(reviewRes.status).toBe(200)

  // Publish facility & service and mark service available
  const pubFac = await apiJson(
    request,
    'POST',
    `/api/v1/admin/directory/facilities/${facId}/publication`,
    adminToken,
    { publication_status: 'published', note: 'Disposable display test fixture' }
  )
  expect(pubFac.status).toBe(200)

  const pubSvc = await apiJson(
    request,
    'POST',
    `/api/v1/admin/directory/services/${svcId}/publication`,
    adminToken,
    { publication_status: 'published', note: 'Disposable display test fixture' }
  )
  expect(pubSvc.status).toBe(200)

  const availSvc = await apiJson(
    request,
    'PATCH',
    `/api/v1/operations/services/${svcId}/availability`,
    adminToken,
    { availability_status: 'available', reason: 'Disposable display test fixture' }
  )
  expect(availSvc.status).toBe(200)

  for (const target of ['partner_requested', 'onboarding', 'active_partner']) {
    const tr = await apiJson(
      request,
      'POST',
      `/api/v1/admin/partnerships/facilities/${facId}/transition`,
      adminToken,
      { target_status: target, reason: `Disposable test fixture -> ${target}` }
    )
    expect(tr.status, `Transition to ${target}: ${JSON.stringify(tr.body)}`).toBe(200)
  }
}

async function seedRealQueueTokens(
  request: any,
  adminToken: string,
  svcId: string,
  ctr1Id: string,
  ctr2Id: string
) {
  const c1 = await apiJson(request, 'POST', '/api/v1/queue/check-in', adminToken, {
    service_id: svcId,
    user_id: 'Walk-in Participant 1',
  })
  const c2 = await apiJson(request, 'POST', '/api/v1/queue/check-in', adminToken, {
    service_id: svcId,
    user_id: 'Walk-in Participant 2',
  })
  const c3 = await apiJson(request, 'POST', '/api/v1/queue/check-in', adminToken, {
    service_id: svcId,
    user_id: 'Walk-in Participant 3',
  })
  const c4 = await apiJson(request, 'POST', '/api/v1/queue/check-in', adminToken, {
    service_id: svcId,
    user_id: 'Walk-in Participant 4',
  })
  expect(c1.status).toBe(201)
  expect(c2.status).toBe(201)
  expect(c3.status).toBe(201)
  expect(c4.status).toBe(201)

  // c1 -> IN_SERVICE at ctr1
  const s1 = await apiJson(request, 'POST', `/api/v1/queue/${c1.body.id}/call`, adminToken, {
    counter_id: ctr1Id,
  })
  expect(s1.status).toBe(200)
  const st1 = await apiJson(request, 'POST', `/api/v1/queue/${c1.body.id}/start`, adminToken, {
    counter_id: ctr1Id,
  })
  expect(st1.status).toBe(200)

  // c2 -> CALLED at ctr2
  const s2 = await apiJson(request, 'POST', `/api/v1/queue/${c2.body.id}/call`, adminToken, {
    counter_id: ctr2Id,
  })
  expect(s2.status).toBe(200)

  // c3 & c4 remain WAITING
  return {
    inServiceCode: c1.body.token_code,
    calledCode: c2.body.token_code,
    waitingCodes: [c3.body.token_code, c4.body.token_code],
  }
}

test.describe('Phase 2F.4 — Secure Public Queue Display', () => {
  let fx: Fixture2F4
  let liveCodes: { inServiceCode: string; calledCode: string; waitingCodes: string[] }
  let simCodes: { inServiceCode: string; calledCode: string; waitingCodes: string[] }

  test.beforeAll(async ({ request }) => {
    const suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
    const pass = 'Pass@2f4Test!'

    const adminLogin = await request.post(`${BACKEND_URL}/api/v1/auth/login`, {
      data: { email: 'admin@queless.gov.in', password: 'queuelessbharat' },
    })
    expect(adminLogin.status()).toBe(200)
    const adminToken = (await adminLogin.json()).access_token

    // 1. Disposable fictional unpartnered facility (shows live blockers)
    const blockedFac = await apiJson(
      request,
      'POST',
      '/api/v1/admin/directory/facilities',
      adminToken,
      {
        name: `Draft Civic Desk ${suffix}`,
        category: 'public_service_centre',
        address: '10 Blocked Lane',
        city: 'Draftpur',
        state: 'DemoState',
        timezone: 'Asia/Kolkata',
        ownership_type: 'government',
        data_provenance: 'manually_maintained',
      }
    )
    expect(blockedFac.status).toBe(201)

    // 2. Disposable fictional live-eligible facility (populated with real queue tokens)
    const liveFac = await apiJson(
      request,
      'POST',
      '/api/v1/admin/directory/facilities',
      adminToken,
      {
        name: `City General Hospital ${suffix}`,
        category: 'hospital',
        address: '15 Civic Avenue',
        city: 'Jaipur',
        state: 'Rajasthan',
        timezone: 'Asia/Kolkata',
        ownership_type: 'government',
        data_provenance: 'manually_maintained',
      }
    )
    expect(liveFac.status).toBe(201)
    const liveSvc = await apiJson(
      request,
      'POST',
      `/api/v1/admin/directory/facilities/${liveFac.body.id}/services`,
      adminToken,
      {
        name: 'General OPD',
        token_prefix: 'OPD',
        data_provenance: 'manually_maintained',
      }
    )
    expect(liveSvc.status).toBe(201)
    const liveCtr1 = await apiJson(request, 'POST', '/api/v1/counters', adminToken, {
      service_id: liveSvc.body.id,
      name: 'Counter 1',
      status: 'active',
    })
    const liveCtr2 = await apiJson(request, 'POST', '/api/v1/counters', adminToken, {
      service_id: liveSvc.body.id,
      name: 'Counter 2',
      status: 'active',
    })
    expect(liveCtr1.status).toBe(201)
    expect(liveCtr2.status).toBe(201)

    // 3. Disposable empty live-eligible facility (for honest empty board screenshot)
    const emptyLiveFac = await apiJson(
      request,
      'POST',
      '/api/v1/admin/directory/facilities',
      adminToken,
      {
        name: `Quiet Municipal Annex ${suffix}`,
        category: 'municipal_service_centre',
        address: '22 Quiet Street',
        city: 'Jaipur',
        state: 'Rajasthan',
        timezone: 'Asia/Kolkata',
        ownership_type: 'government',
        data_provenance: 'manually_maintained',
      }
    )
    expect(emptyLiveFac.status).toBe(201)
    const emptySvc = await apiJson(
      request,
      'POST',
      `/api/v1/admin/directory/facilities/${emptyLiveFac.body.id}/services`,
      adminToken,
      {
        name: 'Citizen Helpdesk',
        token_prefix: 'HLP',
        data_provenance: 'manually_maintained',
      }
    )
    expect(emptySvc.status).toBe(201)
    const emptyCtr = await apiJson(request, 'POST', '/api/v1/counters', adminToken, {
      service_id: emptySvc.body.id,
      name: 'Desk A',
      status: 'active',
    })
    expect(emptyCtr.status).toBe(201)

    // 4. Disposable simulated fixture facility (for Preview display mode)
    const simFac = await apiJson(
      request,
      'POST',
      '/api/v1/admin/directory/facilities',
      adminToken,
      {
        name: `Demo Preview Clinic ${suffix}`,
        category: 'hospital',
        address: '1 Sandbox Way',
        city: 'Simcity',
        state: 'DemoState',
        timezone: 'Asia/Kolkata',
        ownership_type: 'private',
        data_provenance: 'simulated',
      }
    )
    expect(simFac.status).toBe(201)
    const simSvc = await apiJson(
      request,
      'POST',
      `/api/v1/admin/directory/facilities/${simFac.body.id}/services`,
      adminToken,
      { name: 'Simulated OPD', token_prefix: 'SIM', data_provenance: 'simulated' }
    )
    expect(simSvc.status).toBe(201)
    const simCtr1 = await apiJson(request, 'POST', '/api/v1/counters', adminToken, {
      service_id: simSvc.body.id,
      name: 'Window A',
      status: 'active',
    })
    const simCtr2 = await apiJson(request, 'POST', '/api/v1/counters', adminToken, {
      service_id: simSvc.body.id,
      name: 'Window B',
      status: 'active',
    })
    expect(simCtr1.status).toBe(201)
    expect(simCtr2.status).toBe(201)

    // Staff accounts
    const mgrEmail = `mgr-2f4-${suffix}@example.org`
    const opEmail = `op-2f4-${suffix}@example.org`
    const mgrUser = await apiJson(request, 'POST', '/api/v1/admin/users', adminToken, {
      email: mgrEmail,
      full_name: 'Display Manager',
      password: pass,
      role: 'OPERATOR',
    })
    const opUser = await apiJson(request, 'POST', '/api/v1/admin/users', adminToken, {
      email: opEmail,
      full_name: 'Counter Operator',
      password: pass,
      role: 'OPERATOR',
    })
    expect(mgrUser.status).toBe(201)
    expect(opUser.status).toBe(201)

    for (const fid of [liveFac.body.id, blockedFac.body.id, emptyLiveFac.body.id, simFac.body.id]) {
      const m = await apiJson(request, 'POST', `/api/v1/facilities/${fid}/memberships`, adminToken, {
        user_id: mgrUser.body.id,
        facility_role: 'FACILITY_MANAGER',
      })
      expect(m.status).toBe(201)
    }

    const opFm = await apiJson(
      request,
      'POST',
      `/api/v1/facilities/${liveFac.body.id}/memberships`,
      adminToken,
      {
        user_id: opUser.body.id,
        facility_role: 'OPERATOR',
        assigned_service_id: liveSvc.body.id,
      }
    )
    expect(opFm.status).toBe(201)
    const opCa = await apiJson(
      request,
      'POST',
      `/api/v1/facilities/${liveFac.body.id}/counter-assignments`,
      adminToken,
      { counter_id: liveCtr1.body.id, facility_membership_id: opFm.body.id }
    )
    expect(opCa.status).toBe(201)

    // Assign an operator to emptyLiveFac so it passes readiness checks cleanly too
    const opEmptyUser = await apiJson(request, 'POST', '/api/v1/admin/users', adminToken, {
      email: `op-empty-${suffix}@example.org`,
      full_name: 'Annex Operator',
      password: pass,
      role: 'OPERATOR',
    })
    expect(opEmptyUser.status).toBe(201)
    const opEmptyFm = await apiJson(
      request,
      'POST',
      `/api/v1/facilities/${emptyLiveFac.body.id}/memberships`,
      adminToken,
      {
        user_id: opEmptyUser.body.id,
        facility_role: 'OPERATOR',
        assigned_service_id: emptySvc.body.id,
      }
    )
    expect(opEmptyFm.status).toBe(201)
    const opEmptyCa = await apiJson(
      request,
      'POST',
      `/api/v1/facilities/${emptyLiveFac.body.id}/counter-assignments`,
      adminToken,
      { counter_id: emptyCtr.body.id, facility_membership_id: opEmptyFm.body.id }
    )
    expect(opEmptyCa.status).toBe(201)

    // Activate disposable live fixtures (never touches persistent UAT facilities)
    await activateLiveFictionalFacility(
      request,
      adminToken,
      liveFac.body.id,
      liveFac.body.name,
      liveSvc.body.id
    )
    await activateLiveFictionalFacility(
      request,
      adminToken,
      emptyLiveFac.body.id,
      emptyLiveFac.body.name,
      emptySvc.body.id
    )

    // Seed real queue sessions into liveFac and simFac
    liveCodes = await seedRealQueueTokens(
      request,
      adminToken,
      liveSvc.body.id,
      liveCtr1.body.id,
      liveCtr2.body.id
    )
    simCodes = await seedRealQueueTokens(
      request,
      adminToken,
      simSvc.body.id,
      simCtr1.body.id,
      simCtr2.body.id
    )

    fx = {
      adminToken,
      mgrEmail,
      mgrPass: pass,
      opEmail,
      opPass: pass,
      blockedFacId: blockedFac.body.id,
      simFacId: simFac.body.id,
      simFacName: simFac.body.name,
      simSvcId: simSvc.body.id,
      simCtr1Id: simCtr1.body.id,
      simCtr2Id: simCtr2.body.id,
      liveFacId: liveFac.body.id,
      liveFacName: liveFac.body.name,
      liveSvcId: liveSvc.body.id,
      liveCtr1Id: liveCtr1.body.id,
      liveCtr2Id: liveCtr2.body.id,
      emptyLiveFacId: emptyLiveFac.body.id,
    }
  })

  test('operator is denied display management and nav item is hidden', async ({ page }) => {
    await uiLogin(page, fx.opEmail, fx.opPass)
    await expect(page.locator('#auth-user-badge')).toBeVisible({ timeout: 15000 })
    await expect(page.getByRole('link', { name: 'Displays' })).toHaveCount(0)

    await page.goto('/partner/displays')
    await expect(page.getByTestId('displays-unauthorized')).toBeVisible()
    await expect(page.getByText('Manager Access Required')).toBeVisible()
  })

  test('manager creates, rotates, revokes credentials; captures management screenshots', async ({
    page,
    request,
  }) => {
    await uiLogin(page, fx.mgrEmail, fx.mgrPass)
    await page.goto('/partner/displays')
    await expect(page.getByTestId('partner-displays-page')).toBeVisible()

    // Select live facility
    await page.selectOption('#partner-facility-select', fx.liveFacId)
    await expect(page.getByTestId('displays-quota')).toContainText('0 / 10 active screens')

    // Create screen credential — URL must be MASKED by default (never leaked in screenshots!)
    await page.fill('[data-testid="input-display-label"]', 'Main Lobby TV')
    await page.getByTestId('btn-create-display').click()

    await expect(page.getByTestId('display-onetime-secret')).toBeVisible()
    const urlInput = page.getByTestId('onetime-display-url')
    const maskedUrl = await urlInput.inputValue()
    expect(maskedUrl).toContain('#qbd_•••')
    expect(maskedUrl).not.toMatch(/#qbd_[A-Za-z0-9_-]{20,}/)

    // Verify screenshots of management page (MASKED credential — zero secret exposure!)
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.evaluate(() => {
      document.documentElement.classList.remove('dark')
      localStorage.setItem('qb_theme', 'light')
    })
    await page.waitForTimeout(200)
    await saveShot(page, 'partner-displays-light-desktop.png')

    await page.click('#btn-theme-toggle')
    await expect(page.locator('html')).toHaveClass(/dark/)
    await page.waitForTimeout(200)
    await saveShot(page, 'partner-displays-dark-desktop.png')

    await page.setViewportSize({ width: 390, height: 844 })
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    )
    expect(overflow).toBe(false)
    await page.waitForTimeout(200)
    await saveShot(page, 'partner-displays-dark-mobile.png')

    // Deliberately reveal, read, then hide again
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.getByTestId('btn-toggle-display-url').click()
    const shareUrl = await urlInput.inputValue()
    expect(shareUrl).toContain('/display#qbd_')
    const firstToken = decodeURIComponent(shareUrl.split('#')[1])
    await page.getByTestId('btn-toggle-display-url').click()
    expect(await urlInput.inputValue()).toContain('#qbd_•••')

    // Rotate credential -> old link immediately returns 401; new link masked by default
    await page.getByTestId('btn-rotate-Main Lobby TV').click()
    await page.getByTestId('btn-confirm-display-action').click()
    await expect(page.getByTestId('displays-notice')).toContainText('Rotated')
    expect(await page.getByTestId('onetime-display-url').inputValue()).toContain('#qbd_•••')
    await page.getByTestId('btn-toggle-display-url').click()
    const newUrl = await page.getByTestId('onetime-display-url').inputValue()
    const secondToken = decodeURIComponent(newUrl.split('#')[1])
    expect(secondToken).not.toBe(firstToken)

    const oldCheck = await request.get(`${BACKEND_URL}/api/v1/display/board`, {
      headers: { 'X-Display-Token': firstToken },
    })
    expect(oldCheck.status()).toBe(401)

    // Revoke credential -> new link immediately returns 401
    await page.getByTestId('btn-revoke-Main Lobby TV').click()
    await page.getByTestId('btn-confirm-display-action').click()
    await expect(page.getByTestId('displays-notice')).toContainText('Revoked')
    const newCheck = await request.get(`${BACKEND_URL}/api/v1/display/board`, {
      headers: { 'X-Display-Token': secondToken },
    })
    expect(newCheck.status()).toBe(401)

    // Also verify blocked facility clearly shows live eligibility blockers
    await page.selectOption('#partner-facility-select', fx.blockedFacId)
    await expect(page.getByTestId('displays-live-blockers')).toBeVisible()
    await expect(page.getByTestId('displays-live-blockers')).toContainText('active partnership')
  })

  test('standalone display renders real live, preview, empty, and cleared states safely', async ({
    page,
    request,
  }) => {
    const consoleLogs: string[] = []
    page.on('console', (msg) => consoleLogs.push(msg.text()))

    // Create real live, empty, and preview credentials via backend API
    const liveCred = await apiJson(
      request,
      'POST',
      `/api/v1/operations/facilities/${fx.liveFacId}/display-tokens`,
      fx.adminToken,
      { label: 'OPD Hall Display', mode: 'live', expires_in_days: 7 }
    )
    expect(liveCred.status).toBe(201)
    const liveTok: string = liveCred.body.token

    const emptyCred = await apiJson(
      request,
      'POST',
      `/api/v1/operations/facilities/${fx.emptyLiveFacId}/display-tokens`,
      fx.adminToken,
      { label: 'Annex Waiting Screen', mode: 'live', expires_in_days: 7 }
    )
    expect(emptyCred.status).toBe(201)
    const emptyTok: string = emptyCred.body.token

    const simCred = await apiJson(
      request,
      'POST',
      `/api/v1/operations/facilities/${fx.simFacId}/display-tokens`,
      fx.adminToken,
      { label: 'Preview Sandbox TV', mode: 'preview', expires_in_days: 7 }
    )
    expect(simCred.status).toBe(201)
    const simTok: string = simCred.body.token

    // 1. Live populated TV display — verify fragment stripping & zero storage/logs
    await page.setViewportSize({ width: 1920, height: 1080 })
    await page.goto(`/display#${liveTok}`)
    await expect(page.getByTestId('display-section-calling')).toContainText(liveCodes.calledCode)
    await expect(page.getByTestId('display-section-in-service')).toContainText(
      liveCodes.inServiceCode
    )
    await expect(page.getByTestId('display-section-waiting')).toContainText(
      liveCodes.waitingCodes[0]
    )
    await expect(page.getByTestId('display-connection-status')).toContainText('Live')
    await expect(page.getByTestId('display-preview-warning')).toHaveCount(0)
    await expect(page.getByTestId('display-nonprod-banner')).toContainText(
      'NON-PRODUCTION ENVIRONMENT'
    )

    // URL fragment stripped immediately
    expect(page.url()).not.toContain(liveTok)
    expect(page.url()).not.toContain('#')

    // Zero portal navigation links
    await expect(page.getByRole('link', { name: 'Partner Portal' })).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Control Center' })).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Citizen Portal' })).toHaveCount(0)

    // Never persisted in localStorage/sessionStorage
    const storageDump = await page.evaluate(
      () => JSON.stringify({ ls: { ...localStorage }, ss: { ...sessionStorage } })
    )
    expect(storageDump).not.toContain(liveTok)
    expect(consoleLogs.join('\n')).not.toContain(liveTok)

    // Light & dark 1920x1080 TV screenshots
    await page.evaluate(() => {
      document.documentElement.classList.remove('dark')
      localStorage.setItem('qb_theme', 'light')
    })
    await page.waitForTimeout(150)
    await saveShot(page, 'display-live-light-1920x1080.png')

    await page.getByTestId('btn-display-theme-toggle').focus()
    await page.keyboard.press('Enter')
    await expect(page.locator('html')).toHaveClass(/dark/)
    await page.waitForTimeout(200)
    await saveShot(page, 'display-live-dark-1920x1080.png')

    // 1280x720 and mobile responsive overflow check
    for (const vp of [
      { width: 1280, height: 720 },
      { width: 768, height: 1024 },
      { width: 390, height: 844 },
      { width: 320, height: 700 },
    ]) {
      await page.setViewportSize(vp)
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1
      )
      expect(overflow, `Horizontal overflow at ${vp.width}x${vp.height}`).toBe(false)
    }
    await page.setViewportSize({ width: 390, height: 844 })
    await saveShot(page, 'display-live-dark-mobile.png')

    // 2. Reload clears credential & shows honest reload notice
    await page.reload()
    await expect(page.getByTestId('display-state-missing_credential')).toBeVisible()
    await expect(page.getByTestId('display-state-missing_credential')).toContainText(
      'reopening the authorized display link'
    )

    // 3. Simulated Preview display with unmistakable persistent banner
    await page.setViewportSize({ width: 1280, height: 720 })
    await page.goto(`/display#${simTok}`)
    await expect(page.getByTestId('display-preview-warning')).toBeVisible()
    await expect(page.getByTestId('display-section-calling')).toContainText(simCodes.calledCode)
    await saveShot(page, 'display-preview-dark-1280x720.png')

    // 4. Honest empty live display
    await page.goto(`/display#${emptyTok}`)
    await expect(page.getByTestId('display-section-calling')).toContainText(
      'No tokens are being called right now.'
    )
    await saveShot(page, 'display-empty-dark-1280x720.png')

    // 5. Stale / disconnected state (>20s without refresh clears old queue calls)
    await page.clock.install()
    await page.goto(`/display#${liveTok}`)
    await expect(page.getByTestId('display-section-calling')).toContainText(liveCodes.calledCode)
    await page.route('**/api/v1/display/board', (route) => route.abort('failed'))
    await page.clock.runFor(22000)
    await expect(page.getByTestId('display-state-disconnected')).toBeVisible()
    await expect(page.getByTestId('display-section-calling')).toHaveCount(0)
    await expect(page.locator('body')).not.toContainText(liveCodes.calledCode)
    await saveShot(page, 'display-disconnected-dark-1280x720.png')
    await page.unroute('**/api/v1/display/board')
  })

  test('active display immediately clears when facility is suspended during polling', async ({
    page,
    request,
  }) => {
    const liveCred = await apiJson(
      request,
      'POST',
      `/api/v1/operations/facilities/${fx.liveFacId}/display-tokens`,
      fx.adminToken,
      { label: 'Suspension Test TV', mode: 'live', expires_in_days: 7 }
    )
    expect(liveCred.status).toBe(201)

    await page.goto(`/display#${liveCred.body.token}`)
    await expect(page.getByTestId('display-section-calling')).toContainText(liveCodes.calledCode)

    // Suspend facility mid-session -> next poll (~5s) returns 403 and clears board immediately
    const susp = await apiJson(
      request,
      'POST',
      `/api/v1/admin/partnerships/facilities/${fx.liveFacId}/transition`,
      fx.adminToken,
      { target_status: 'suspended', reason: 'Test suspension mid-polling' }
    )
    expect(susp.status).toBe(200)

    await expect(page.getByTestId('display-state-ineligible')).toBeVisible({ timeout: 10000 })
    await expect(page.locator('body')).not.toContainText(liveCodes.calledCode)
  })

  test('overflow indicators, long labels, and obsolete in-flight response rejection work safely', async ({
    page,
    request,
  }) => {
    const liveCred = await apiJson(
      request,
      'POST',
      `/api/v1/operations/facilities/${fx.emptyLiveFacId}/display-tokens`,
      fx.adminToken,
      { label: 'Long Label & Overflow TV', mode: 'live', expires_in_days: 7 }
    )
    expect(liveCred.status).toBe(201)

    // 1. Intercepted max-size payload with truthful overflow + long facility/service/token names
    await page.route('**/api/v1/display/board', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          facility: {
            name: 'District Multispeciality Government General Hospital & Diagnostic Complex Wing B',
            city: 'Jaipur',
            state: 'Rajasthan',
            timezone: 'Asia/Kolkata',
          },
          screen_label: 'Ground Floor Main Waiting Hall TV',
          mode: 'live',
          is_simulated_preview: false,
          environment: 'development',
          is_production: false,
          generated_at: new Date().toISOString(),
          refresh_interval_seconds: 5,
          stale_after_seconds: 20,
          services: [
            { name: 'Cardiology & General Medicine OPD', waiting_count: 25, active_counters: 4 },
          ],
          now_calling: Array.from({ length: 12 }, (_, i) => ({
            token_code: `CARD-${101 + i}`,
            service_name: 'Cardiology & General Medicine OPD',
            counter_label: `Counter ${i + 1}`,
          })),
          in_service: Array.from({ length: 12 }, (_, i) => ({
            token_code: `MED-${201 + i}`,
            service_name: 'Cardiology & General Medicine OPD',
            counter_label: `Window ${i + 1}`,
          })),
          next_waiting: Array.from({ length: 20 }, (_, i) => ({
            token_code: `WT-${301 + i}`,
            service_name: 'Cardiology & General Medicine OPD',
          })),
          counts: { now_calling: 15, in_service: 14, waiting: 27 },
          limits: { now_calling: 12, in_service: 12, waiting: 20 },
        }),
      })
    )

    await page.setViewportSize({ width: 1920, height: 1080 })
    await page.goto(`/display#${liveCred.body.token}`)
    await expect(page.getByTestId('display-overflow-calling')).toContainText(
      'Showing 12 of 15 active calls'
    )
    await expect(page.getByTestId('display-overflow-in-service')).toContainText(
      'Showing 12 of 14 in service'
    )
    await expect(page.getByTestId('display-overflow-waiting')).toContainText(
      'Showing 20 of 27 waiting'
    )
    await page.evaluate(() => {
      document.documentElement.classList.add('dark')
      localStorage.setItem('qb_theme', 'dark')
    })
    await page.waitForTimeout(150)
    const overflowTv = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    )
    expect(overflowTv).toBe(false)
    await saveShot(page, 'display-overflow-dark-1920x1080.png')

    // 2. Verify obsolete in-flight 200 cannot restore board after a 401 revocation
    let callCount = 0
    await page.unroute('**/api/v1/display/board')
    await page.route('**/api/v1/display/board', async (route) => {
      callCount += 1
      if (callCount === 1) {
        await new Promise((r) => setTimeout(r, 400))
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            facility: { name: 'Stale Ghost', city: 'X', state: 'Y', timezone: 'Asia/Kolkata' },
            screen_label: 'Old',
            mode: 'live',
            is_simulated_preview: false,
            environment: 'development',
            is_production: false,
            generated_at: new Date().toISOString(),
            refresh_interval_seconds: 5,
            stale_after_seconds: 20,
            services: [],
            now_calling: [{ token_code: 'GHOST-999', service_name: 'Old', counter_label: 'C1' }],
            in_service: [],
            next_waiting: [],
            counts: { now_calling: 1, in_service: 0, waiting: 0 },
            limits: { now_calling: 12, in_service: 12, waiting: 20 },
          }),
        })
      }
      return route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ detail: 'Revoked' }),
      })
    })
    // Trigger hash swap with a second valid-format token while first is in flight
    const secondTok = 'qbd_' + 'B'.repeat(43)
    await page.goto(`/display#${liveCred.body.token}`)
    await page.waitForTimeout(50)
    await page.evaluate((t) => {
      window.location.hash = `#${t}`
    }, secondTok)
    await expect(page.getByTestId('display-state-auth_error')).toBeVisible()
    await page.waitForTimeout(600)
    await expect(page.locator('body')).not.toContainText('GHOST-999')
    await page.unroute('**/api/v1/display/board')
  })

  test('full operational UAT journey: citizen -> operator -> display -> reports -> CSV -> revoke', async ({
    request,
  }) => {
    const suffix = `${Date.now().toString(36)}`
    // 1. Admin creates fictional facility, service, counter (zero staffed capacity initially!)
    const facRes = await apiJson(request, 'POST', '/api/v1/admin/directory/facilities', fx.adminToken, {
      name: `UAT End-to-End Clinic ${suffix}`,
      category: 'hospital',
      address: '101 UAT Marg',
      city: 'Jaipur',
      state: 'Rajasthan',
      timezone: 'Asia/Kolkata',
      ownership_type: 'government',
      data_provenance: 'manually_maintained',
    })
    expect(facRes.status).toBe(201)
    const facId = facRes.body.id
    const svcRes = await apiJson(
      request,
      'POST',
      `/api/v1/admin/directory/facilities/${facId}/services`,
      fx.adminToken,
      { name: 'UAT General OPD', token_prefix: 'UAT', data_provenance: 'manually_maintained' }
    )
    expect(svcRes.status).toBe(201)
    const svcId = svcRes.body.id
    const ctr1 = await apiJson(request, 'POST', '/api/v1/counters', fx.adminToken, {
      service_id: svcId,
      name: 'UAT Desk 1',
      status: 'active',
    })
    expect(ctr1.status).toBe(201)

    // Create manager & operator
    const pass = 'Pass@Uat2f5!'
    const mgrU = await apiJson(request, 'POST', '/api/v1/admin/users', fx.adminToken, {
      email: `uat-mgr-${suffix}@example.org`,
      full_name: 'UAT Manager',
      password: pass,
      role: 'OPERATOR',
    })
    const opU = await apiJson(request, 'POST', '/api/v1/admin/users', fx.adminToken, {
      email: `uat-op-${suffix}@example.org`,
      full_name: 'UAT Operator',
      password: pass,
      role: 'OPERATOR',
    })
    const citU = await apiJson(request, 'POST', '/api/v1/admin/users', fx.adminToken, {
      email: `uat-cit-${suffix}@example.org`,
      full_name: 'Confidential Citizen Name',
      password: pass,
      role: 'CITIZEN',
    })
    expect(mgrU.status).toBe(201)
    expect(opU.status).toBe(201)
    expect(citU.status).toBe(201)

    await apiJson(request, 'POST', `/api/v1/facilities/${facId}/memberships`, fx.adminToken, {
      user_id: mgrU.body.id,
      facility_role: 'FACILITY_MANAGER',
    })
    const opFm = await apiJson(request, 'POST', `/api/v1/facilities/${facId}/memberships`, fx.adminToken, {
      user_id: opU.body.id,
      facility_role: 'OPERATOR',
      assigned_service_id: svcId,
    })
    await apiJson(request, 'POST', `/api/v1/facilities/${facId}/counter-assignments`, fx.adminToken, {
      counter_id: ctr1.body.id,
      facility_membership_id: opFm.body.id,
    })

    // 2. Activate partnership + publication
    await activateLiveFictionalFacility(request, fx.adminToken, facId, facRes.body.name, svcId)

    // Login as manager, operator, citizen using isolated browser-like CSRF contexts
    const login = async (email: string) => {
      const api = await (await import('@playwright/test')).request.newContext({
        baseURL: BACKEND_URL,
      })
      try {
        const csrfResp = await api.get('/api/v1/auth/csrf')
        expect(csrfResp.status()).toBe(200)
        const { csrf_token } = (await csrfResp.json()) as { csrf_token: string }
        const r = await api.post('/api/v1/auth/login', {
          headers: { 'X-CSRF-Token': csrf_token },
          data: { email, password: pass },
        })
        expect(r.status()).toBe(200)
        const body = (await r.json()) as { access_token: string }
        expect(body.access_token).toBeTruthy()
        return body.access_token
      } finally {
        await api.dispose()
      }
    }
    const mgrTok = await login(`uat-mgr-${suffix}@example.org`)
    const opTok = await login(`uat-op-${suffix}@example.org`)
    const citTok = await login(`uat-cit-${suffix}@example.org`)

    // 3. Citizen checks in -> joins live queue
    const join1 = await apiJson(request, 'POST', '/api/v1/queue/check-in', citTok, {
      service_id: svcId,
    })
    expect(join1.status).toBe(201)
    const tokCode = join1.body.token_code

    // 4. Pause counter -> zero active capacity must NOT invent finite wait estimate
    await apiJson(request, 'PATCH', `/api/v1/counters/${ctr1.body.id}/status`, mgrTok, {
      status: 'paused',
    })
    const statusPaused = await apiJson(request, 'GET', `/api/v1/queue/${join1.body.id}/status`, citTok)
    expect(statusPaused.status).toBe(200)
    expect(statusPaused.body.estimated_wait_minutes ?? null).toBeNull()
    await apiJson(request, 'PATCH', `/api/v1/counters/${ctr1.body.id}/status`, mgrTok, {
      status: 'active',
    })

    // 5. Manager creates display link
    const dispCred = await apiJson(
      request,
      'POST',
      `/api/v1/operations/facilities/${facId}/display-tokens`,
      mgrTok,
      { label: 'UAT Hall Display', mode: 'live', allowed_service_ids: [svcId] }
    )
    expect(dispCred.status).toBe(201)
    const dispTok = dispCred.body.token

    // 6. Operator calls next -> display shows CALLED -> starts -> IN_SERVICE -> completes
    const called = await apiJson(
      request,
      'POST',
      `/api/v1/queue/services/${svcId}/call-next`,
      opTok,
      {
        counter_id: ctr1.body.id,
      }
    )
    expect(called.status).toBe(200)
    const bCalled = await request.get(`${BACKEND_URL}/api/v1/display/board`, {
      headers: { 'X-Display-Token': dispTok },
    })
    expect(bCalled.status()).toBe(200)
    const bCalledText = await bCalled.text()
    expect(bCalledText).toContain(tokCode)
    expect(bCalledText).not.toContain('Confidential Citizen Name')

    const started = await apiJson(request, 'POST', `/api/v1/queue/${join1.body.id}/start`, opTok, {
      counter_id: ctr1.body.id,
    })
    expect(started.status).toBe(200)
    const completed = await apiJson(request, 'POST', `/api/v1/queue/${join1.body.id}/complete`, opTok, {})
    expect(completed.status).toBe(200)

    // 7. Reports & CSV export reflect persisted completion without PII
    const repSum = await apiJson(
      request,
      'GET',
      `/api/v1/operations/facilities/${facId}/reports/summary`,
      mgrTok
    )
    expect(repSum.status).toBe(200)
    expect(repSum.body.completion_activity.completed_sessions).toBe(1)

    const csvResp = await request.get(
      `${BACKEND_URL}/api/v1/operations/facilities/${facId}/reports/export.csv?dataset=summary`,
      { headers: { Authorization: `Bearer ${mgrTok}` } }
    )
    expect(csvResp.status()).toBe(200)
    const csvText = await csvResp.text()
    expect(csvText).not.toContain('Confidential Citizen Name')
    expect(csvText).not.toContain(dispTok)

    // 8. Admin Control Analytics includes completed activity
    const adminOverview = await apiJson(
      request,
      'GET',
      '/api/v1/admin/analytics/overview',
      fx.adminToken
    )
    expect(adminOverview.status).toBe(200)
    expect(adminOverview.body.completion_activity.completed_sessions).toBeGreaterThanOrEqual(1)

    // 9. Rotation & revocation immediately deny subsequent reads
    const rot = await apiJson(
      request,
      'POST',
      `/api/v1/operations/facilities/${facId}/display-tokens/${dispCred.body.credential.id}/rotate`,
      mgrTok,
      {}
    )
    expect(rot.status).toBe(200)
    expect(
      (await request.get(`${BACKEND_URL}/api/v1/display/board`, { headers: { 'X-Display-Token': dispTok } })).status()
    ).toBe(401)
    expect(
      (await request.get(`${BACKEND_URL}/api/v1/display/board`, { headers: { 'X-Display-Token': rot.body.token } })).status()
    ).toBe(200)

    // Unpublish service -> immediate 403
    await apiJson(
      request,
      'POST',
      `/api/v1/admin/directory/services/${svcId}/publication`,
      fx.adminToken,
      { publication_status: 'draft', note: 'UAT unpublish check' }
    )
    expect(
      (await request.get(`${BACKEND_URL}/api/v1/display/board`, { headers: { 'X-Display-Token': rot.body.token } })).status()
    ).toBe(403)
  })
})
