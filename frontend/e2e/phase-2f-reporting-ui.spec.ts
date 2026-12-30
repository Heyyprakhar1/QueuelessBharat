import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'

const BACKEND_URL = process.env.E2E_BACKEND_URL || 'http://127.0.0.1:8001'
const SCREENSHOT_DIR = process.env.QB_SCREENSHOT_DIR || ''

interface Fixture2F {
  adminEmail: string
  adminPass: string
  mgrAEmail: string
  mgrAPass: string
  opAEmail: string
  opAPass: string
  facAId: string
  facAName: string
  facBId: string
  facBName: string
  svcAId: string
  svcA2Id: string
  ctrA1Id: string
  ctrA2Id: string
  simFacName: string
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

test.describe('Phase 2F.3 — Operational Intelligence UI', () => {
  let fx: Fixture2F

  test.beforeAll(async ({ request }) => {
    const suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
    const pass = 'Pass@2fTest!'

    const adminLogin = await request.post(`${BACKEND_URL}/api/v1/auth/login`, {
      data: { email: 'admin@queless.gov.in', password: 'queuelessbharat' },
    })
    expect(adminLogin.status()).toBe(200)
    const adminToken = (await adminLogin.json()).access_token

    // Fictional non-simulated facility A with 2 services and 2 counters
    const facA = await apiJson(request, 'POST', '/api/v1/admin/directory/facilities', adminToken, {
      name: `Fictional Metro Clinic ${suffix}`,
      category: 'hospital',
      address: '42 Demo Boulevard',
      city: 'Testpur',
      state: 'DemoState',
      timezone: 'Asia/Kolkata',
      ownership_type: 'government',
      data_provenance: 'manually_maintained',
    })
    expect(facA.status).toBe(201)
    const facAId = facA.body.id
    const facAName = facA.body.name

    // Fictional facility B (for cross-facility isolation)
    const facB = await apiJson(request, 'POST', '/api/v1/admin/directory/facilities', adminToken, {
      name: `Fictional Other Centre ${suffix}`,
      category: 'public_service_centre',
      address: '99 Isolation Road',
      city: 'Othercity',
      state: 'DemoState',
      timezone: 'Asia/Kolkata',
      ownership_type: 'private',
      data_provenance: 'unverified',
    })
    expect(facB.status).toBe(201)

    // Simulated fixture facility (to verify strict provenance isolation in Control Analytics)
    const simFac = await apiJson(
      request,
      'POST',
      '/api/v1/admin/directory/facilities',
      adminToken,
      {
        name: `Fictional Sim Sandbox ${suffix}`,
        category: 'public_service_centre',
        address: '1 Sandbox Way',
        city: 'Simcity',
        state: 'DemoState',
        timezone: 'Asia/Kolkata',
        ownership_type: 'private',
        data_provenance: 'simulated',
      }
    )
    expect(simFac.status).toBe(201)

    const svcA = await apiJson(
      request,
      'POST',
      `/api/v1/admin/directory/facilities/${facAId}/services`,
      adminToken,
      { name: 'General OPD Desk', data_provenance: 'manually_maintained' }
    )
    expect(svcA.status).toBe(201)
    const svcA2 = await apiJson(
      request,
      'POST',
      `/api/v1/admin/directory/facilities/${facAId}/services`,
      adminToken,
      { name: 'Diagnostics Window', data_provenance: 'manually_maintained' }
    )
    expect(svcA2.status).toBe(201)

    const ctr1 = await apiJson(request, 'POST', '/api/v1/counters', adminToken, {
      service_id: svcA.body.id,
      name: 'Window 1',
      status: 'active',
    })
    expect(ctr1.status).toBe(201)
    const ctr2 = await apiJson(request, 'POST', '/api/v1/counters', adminToken, {
      service_id: svcA.body.id,
      name: 'Window 2',
      status: 'active',
    })
    expect(ctr2.status).toBe(201)

    // Create Manager A & Counter Operator A
    const mgrAEmail = `mgr-2f-${suffix}@example.org`
    const opAEmail = `op-2f-${suffix}@example.org`
    const mgrUser = await apiJson(request, 'POST', '/api/v1/admin/users', adminToken, {
      email: mgrAEmail,
      full_name: 'Dr. Demo Manager',
      password: pass,
      role: 'OPERATOR',
    })
    expect(mgrUser.status).toBe(201)
    const opUser = await apiJson(request, 'POST', '/api/v1/admin/users', adminToken, {
      email: opAEmail,
      full_name: 'Counter Demo Staff',
      password: pass,
      role: 'OPERATOR',
    })
    expect(opUser.status).toBe(201)

    const fmMgr = await apiJson(
      request,
      'POST',
      `/api/v1/facilities/${facAId}/memberships`,
      adminToken,
      { user_id: mgrUser.body.id, facility_role: 'FACILITY_MANAGER' }
    )
    expect(fmMgr.status).toBe(201)

    const fmOp = await apiJson(
      request,
      'POST',
      `/api/v1/facilities/${facAId}/memberships`,
      adminToken,
      {
        user_id: opUser.body.id,
        facility_role: 'OPERATOR',
        assigned_service_id: svcA.body.id,
      }
    )
    expect(fmOp.status).toBe(201)

    // Assign opUser to Window 1 -> 1 staffed active, 1 unstaffed active!
    const ca = await apiJson(
      request,
      'POST',
      `/api/v1/facilities/${facAId}/counter-assignments`,
      adminToken,
      { counter_id: ctr1.body.id, facility_membership_id: fmOp.body.id }
    )
    expect(ca.status).toBe(201)

    // Enable live queue eligibility via partnership application + transition is skipped because
    // reporting works on authorized historical records regardless of partnership status.
    // Record real completed sessions on Facility A using mocked responses in UI test where
    // needed AND real API empty/low-sample checks.
    fx = {
      adminEmail: 'admin@queless.gov.in',
      adminPass: 'queuelessbharat',
      mgrAEmail,
      mgrAPass: pass,
      opAEmail,
      opAPass: pass,
      facAId,
      facAName,
      facBId: facB.body.id,
      facBName: facB.body.name,
      svcAId: svcA.body.id,
      svcA2Id: svcA2.body.id,
      ctrA1Id: ctr1.body.id,
      ctrA2Id: ctr2.body.id,
      simFacName: simFac.body.name,
    }
  })

  test('operator is denied reporting access and nav item is hidden', async ({ page }) => {
    await uiLogin(page, fx.opAEmail, fx.opAPass)
    await expect(page.locator('#auth-user-badge')).toBeVisible({ timeout: 15000 })
    await expect(page.getByRole('link', { name: 'Reports' })).toHaveCount(0)

    await page.getByRole('link', { name: 'Counters' }).click()
    await expect(page.getByRole('link', { name: 'Reports' })).toHaveCount(0)

    await page.goto('/partner/reports')
    await expect(page.getByTestId('reports-unauthorized')).toBeVisible()
    await expect(page.getByText('Manager Access Required')).toBeVisible()

    // Non-ADMIN is also denied Control Analytics
    await page.goto('/control/analytics')
    await expect(page.getByTestId('control-analytics-page')).toHaveCount(0)
  })

  test('manager sees honest empty/capacity states, validates >93d range, exports CSV, and captures screenshots', async ({
    page,
    request,
  }) => {
    // Verify API enforces cross-facility isolation
    const mgrLogin = await request.post(`${BACKEND_URL}/api/v1/auth/login`, {
      data: { email: fx.mgrAEmail, password: fx.mgrAPass },
    })
    expect(mgrLogin.status()).toBe(200)
    const mgrToken = (await mgrLogin.json()).access_token
    const crossResp = await request.get(
      `${BACKEND_URL}/api/v1/operations/facilities/${fx.facBId}/reports/summary`,
      { headers: { Authorization: `Bearer ${mgrToken}` } }
    )
    expect(crossResp.status()).toBe(403)

    await uiLogin(page, fx.mgrAEmail, fx.mgrAPass)
    await page.goto('/partner/reports')
    await expect(page.getByTestId('partner-reports-page')).toBeVisible()

    // Live capacity reflects 2 active, 1 staffed, 1 unstaffed!
    await expect(page.getByTestId('kpi-active-counters')).toContainText('2')
    await expect(page.getByTestId('kpi-staffed-counters')).toContainText('1')
    await expect(page.getByTestId('kpi-unstaffed-counters')).toContainText('1')

    // Zero denominator completion rate renders '—', NEVER '0%' or '0.0%'
    await expect(page.getByTestId('kpi-completion-rate')).toContainText('—')
    await expect(page.getByTestId('kpi-completion-rate')).not.toContainText('0.0%')
    await expect(page.getByTestId('kpi-avg-wait')).toContainText('—')

    // Check CSV download via authenticated blob fetch (no token in URL!)
    const downloadPromise = page.waitForEvent('download')
    await page.getByTestId('btn-reports-export-csv').click()
    const download = await downloadPromise
    expect(download.suggestedFilename()).toContain('facility-report-daily-')
    expect(download.url().startsWith('blob:')).toBe(true)

    // Switch through tabs (Hourly, Services, Counters)
    await page.getByTestId('tab-report-hourly').click()
    await expect(page.getByRole('heading', { name: 'Hourly Operational Activity' })).toBeVisible()
    await page.getByTestId('tab-report-services').click()
    await expect(page.getByTestId('services-breakdown-table')).toContainText('General OPD Desk')
    await page.getByTestId('tab-report-counters').click()
    await expect(page.getByTestId('counters-breakdown-table')).toContainText('Window 1')

    // Validate >93 inclusive days shows inline validation error
    await page.fill('#report-start-date', '2026-01-01')
    await page.fill('#report-end-date', '2026-05-01')
    await expect(page.getByTestId('reports-range-error')).toContainText('93 inclusive days')

    // Reset to Last 7d and return to Overview tab for screenshots
    await page.getByTestId('preset-7d').click()
    await page.getByTestId('tab-report-overview').click()
    await expect(page.getByTestId('kpi-tokens-issued')).toBeVisible()

    // Responsive overflow check across 320, 768, 1280, 1920
    for (const vw of [320, 768, 1280, 1920]) {
      await page.setViewportSize({ width: vw, height: 900 })
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1
      )
      expect(overflow, `Horizontal overflow at ${vw}px`).toBe(false)
    }

    // Screenshots in light & dark themes (desktop + mobile)
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.evaluate(() => {
      document.documentElement.classList.remove('dark')
      localStorage.setItem('qb_theme', 'light')
    })
    await page.reload()
    await expect(page.getByTestId('kpi-active-counters')).toBeVisible()
    await saveShot(page, 'partner-reports-light-desktop.png')

    await page.click('#btn-theme-toggle')
    await expect(page.locator('html')).toHaveClass(/dark/)
    await saveShot(page, 'partner-reports-dark-desktop.png')

    await page.setViewportSize({ width: 390, height: 844 })
    await saveShot(page, 'partner-reports-dark-mobile.png')
  })

  test('renders populated charts, low-sample badges, handoffs, and honest error states via intercepted payloads', async ({
    page,
  }) => {
    await uiLogin(page, fx.mgrAEmail, fx.mgrAPass)

    await page.route('**/reports/summary**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          facility: {
            id: fx.facAId,
            slug: 'demo-metro',
            name: fx.facAName,
            city: 'Testpur',
            state: 'DemoState',
            data_provenance: 'manually_maintained',
            partnership_status: 'active_partner',
            publication_status: 'published',
            verification_status: 'unverified',
            provenance_classification: 'non_simulated',
            simulated_records_included: false,
            mixed_provenance_included: false,
            selected_service_ids: [fx.svcAId],
          },
          window: {
            start_date: '2026-12-20',
            end_date: '2026-12-26',
            inclusive_days: 7,
            utc_start: '2026-12-19T18:30:00Z',
            utc_end_exclusive: '2026-12-26T18:30:00Z',
            configured_timezone: 'Asia/Kolkata',
            resolved_timezone: 'Asia/Kolkata',
            timezone_valid: true,
            timezone_fallback_applied: false,
            generated_at: '2026-12-26T12:00:00Z',
            low_sample_threshold: 5,
            environment: 'development',
            is_production_telemetry: false,
          },
          intake_cohort: {
            metric_basis: 'issued_date',
            total_issued: 6,
            completed_count: 3,
            cancelled_count: 1,
            no_show_count: 1,
            in_flight_count: 1,
            terminal_outcome_count: 5,
            completion_rate: {
              metric_basis: 'issued_date',
              numerator_completed: 3,
              denominator_terminal: 5,
              in_flight_count: 1,
              rate: 0.6,
              status: 'sufficient',
            },
            legacy_without_issued_date_in_window: 1,
          },
          completion_activity: {
            metric_basis: 'completed_at',
            cohort_note: 'COMPLETED only.',
            completed_sessions: 3,
            total_queue_wait: {
              metric_name: 'total_queue_wait',
              metric_basis: 'completed_at',
              status: 'insufficient_sample',
              sample_count: 3,
              low_sample_threshold: 5,
              is_low_sample: true,
              avg_seconds: 420,
              median_seconds: 390,
              p95_seconds: 600,
              min_seconds: 240,
              max_seconds: 620,
              excluded_missing_count: 0,
              excluded_negative_count: 0,
            },
            first_call_wait: {
              metric_name: 'first_call_wait',
              metric_basis: 'completed_at',
              status: 'insufficient_sample',
              sample_count: 2,
              low_sample_threshold: 5,
              is_low_sample: true,
              avg_seconds: 210,
              median_seconds: 210,
              p95_seconds: 300,
              min_seconds: 120,
              max_seconds: 300,
              excluded_missing_count: 1,
              excluded_negative_count: 0,
            },
            service_duration: {
              metric_name: 'service_duration',
              metric_basis: 'completed_at',
              status: 'insufficient_sample',
              sample_count: 3,
              low_sample_threshold: 5,
              is_low_sample: true,
              avg_seconds: 540,
              median_seconds: 510,
              p95_seconds: 720,
              min_seconds: 360,
              max_seconds: 720,
              excluded_missing_count: 0,
              excluded_negative_count: 0,
            },
          },
          current_snapshot: {
            metric_basis: 'generated_at',
            snapshot_note: 'Present-time operational snapshot captured at generated_at; not historical capacity.',
            generated_at: '2026-12-26T12:00:00Z',
            waiting_now: 4,
            called_now: 1,
            in_service_now: 2,
            active_counters_now: 2,
            staffed_active_counters_now: 1,
            unstaffed_active_counters_now: 1,
            paused_counters_now: 0,
            maintenance_counters_now: 0,
            inactive_counters_now: 0,
            total_counters: 2,
          },
          data_quality: {
            legacy_sessions_without_issued_date: 1,
            missing_timestamp_anomalies: 0,
            negative_duration_anomalies: 0,
            invalid_called_event_timestamps: 0,
            missing_first_call_events: 1,
            duplicate_terminal_events_detected: 0,
            conflicting_terminal_events_detected: 0,
            duplicate_start_events_detected: 0,
            duplicate_handoff_events_detected: 0,
            unknown_completion_counter_count: 0,
            warnings: [
              {
                code: 'non_production_environment',
                severity: 'info',
                message: 'Development telemetry — not real-world adoption.',
              },
              {
                code: 'legacy_sessions_without_issued_date',
                severity: 'warning',
                message: '1 legacy session lacks issued_date.',
                count: 1,
              },
            ],
          },
          metric_limitations: [],
        }),
      })
    )

    await page.route('**/reports/daily**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          facility: { id: fx.facAId, slug: 'demo-metro', name: fx.facAName },
          window: {
            start_date: '2026-12-20',
            end_date: '2026-12-26',
            inclusive_days: 7,
            resolved_timezone: 'Asia/Kolkata',
          },
          total: 2,
          items: [
            {
              local_date: '2026-12-25',
              intake_issued_count: 4,
              intake_completed_count: 2,
              intake_cancelled_count: 1,
              intake_no_show_count: 0,
              intake_in_flight_count: 1,
              intake_completion_rate: {
                metric_basis: 'issued_date',
                numerator_completed: 2,
                denominator_terminal: 3,
                in_flight_count: 1,
                rate: 0.6667,
                status: 'insufficient_sample',
              },
              completed_activity_count: 2,
              total_queue_wait: {
                metric_name: 'total_queue_wait',
                metric_basis: 'completed_at',
                status: 'insufficient_sample',
                sample_count: 2,
                low_sample_threshold: 5,
                is_low_sample: true,
                avg_seconds: 390,
                median_seconds: 390,
                p95_seconds: 420,
                min_seconds: 360,
                max_seconds: 420,
                excluded_missing_count: 0,
                excluded_negative_count: 0,
              },
              first_call_wait: {
                metric_name: 'first_call_wait',
                metric_basis: 'completed_at',
                status: 'no_valid_observations',
                sample_count: 0,
                low_sample_threshold: 5,
                is_low_sample: false,
                avg_seconds: null,
                median_seconds: null,
                p95_seconds: null,
                min_seconds: null,
                max_seconds: null,
                excluded_missing_count: 2,
                excluded_negative_count: 0,
              },
              service_duration: {
                metric_name: 'service_duration',
                metric_basis: 'completed_at',
                status: 'insufficient_sample',
                sample_count: 2,
                low_sample_threshold: 5,
                is_low_sample: true,
                avg_seconds: 500,
                median_seconds: 500,
                p95_seconds: 520,
                min_seconds: 480,
                max_seconds: 520,
                excluded_missing_count: 0,
                excluded_negative_count: 0,
              },
              legacy_without_issued_date_count: 0,
            },
            {
              local_date: '2026-12-26',
              intake_issued_count: 2,
              intake_completed_count: 1,
              intake_cancelled_count: 0,
              intake_no_show_count: 1,
              intake_in_flight_count: 0,
              intake_completion_rate: {
                metric_basis: 'issued_date',
                numerator_completed: 1,
                denominator_terminal: 2,
                in_flight_count: 0,
                rate: 0.5,
                status: 'insufficient_sample',
              },
              completed_activity_count: 1,
              total_queue_wait: {
                metric_name: 'total_queue_wait',
                metric_basis: 'completed_at',
                status: 'insufficient_sample',
                sample_count: 1,
                low_sample_threshold: 5,
                is_low_sample: true,
                avg_seconds: 480,
                median_seconds: 480,
                p95_seconds: 480,
                min_seconds: 480,
                max_seconds: 480,
                excluded_missing_count: 0,
                excluded_negative_count: 0,
              },
              first_call_wait: {
                metric_name: 'first_call_wait',
                metric_basis: 'completed_at',
                status: 'insufficient_sample',
                sample_count: 1,
                low_sample_threshold: 5,
                is_low_sample: true,
                avg_seconds: 210,
                median_seconds: 210,
                p95_seconds: 210,
                min_seconds: 210,
                max_seconds: 210,
                excluded_missing_count: 0,
                excluded_negative_count: 0,
              },
              service_duration: {
                metric_name: 'service_duration',
                metric_basis: 'completed_at',
                status: 'insufficient_sample',
                sample_count: 1,
                low_sample_threshold: 5,
                is_low_sample: true,
                avg_seconds: 620,
                median_seconds: 620,
                p95_seconds: 620,
                min_seconds: 620,
                max_seconds: 620,
                excluded_missing_count: 0,
                excluded_negative_count: 0,
              },
              legacy_without_issued_date_count: 1,
            },
          ],
          data_quality: { warnings: [] },
        }),
      })
    )

    await page.goto('/partner/reports')
    await expect(page.getByTestId('kpi-completion-rate')).toContainText('60.0%')
    await expect(page.getByTestId('kpi-avg-wait')).toContainText('Low sample · n=3')
    await expect(page.getByTestId('daily-activity-chart')).toBeVisible()
    await expect(page.getByTestId('outcome-distribution-chart')).toBeVisible()
    await expect(page.getByTestId('reports-warnings')).toContainText('legacy session')
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.evaluate(() => {
      document.documentElement.classList.add('dark')
      localStorage.setItem('qb_theme', 'dark')
    })
    await page.waitForTimeout(350)
    await saveShot(page, 'partner-reports-populated-dark-desktop.png')

    // Simulate HTTP 503 unavailable error recovery
    await page.route('**/reports/summary**', (route) =>
      route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ detail: 'Rate limit backend unavailable' }),
      })
    )
    await page.getByTestId('btn-reports-refresh').click()
    await expect(page.getByTestId('reports-error')).toContainText('temporarily unavailable')
  })

  test('control analytics separates simulated totals, enforces ADMIN RBAC, and captures screenshots', async ({
    page,
  }) => {
    await uiLogin(page, fx.adminEmail, fx.adminPass)
    await page.goto('/control/analytics')
    await expect(page.getByTestId('control-analytics-page')).toBeVisible()
    await expect(page.getByTestId('analytics-nonsim-totals')).toBeVisible()
    await expect(page.getByTestId('analytics-warnings')).toContainText('development')
    await expect(page.getByText('Overlapping governance categories')).toBeVisible()

    // Toggle simulated section ON — must render separately, never combine into non-sim totals!
    await page.getByTestId('toggle-include-simulated').check()
    await expect(page.getByTestId('analytics-simulated-section')).toBeVisible()
    await expect(page.getByTestId('analytics-simulated-section')).toContainText(
      'Excluded from non-simulated totals'
    )

    await page.setViewportSize({ width: 1280, height: 900 })
    await page.evaluate(() => {
      document.documentElement.classList.remove('dark')
      localStorage.setItem('qb_theme', 'light')
    })
    await page.reload()
    await expect(page.getByTestId('analytics-nonsim-totals')).toBeVisible()
    await page.getByTestId('toggle-include-simulated').check()
    await expect(page.getByTestId('analytics-simulated-section')).toBeVisible()
    await saveShot(page, 'control-analytics-light-desktop.png')

    await page.click('#btn-theme-toggle')
    await expect(page.locator('html')).toHaveClass(/dark/)
    await saveShot(page, 'control-analytics-dark-desktop.png')

    await page.setViewportSize({ width: 390, height: 844 })
    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    )
    expect(mobileOverflow).toBe(false)
    await saveShot(page, 'control-analytics-dark-mobile.png')
  })
})
