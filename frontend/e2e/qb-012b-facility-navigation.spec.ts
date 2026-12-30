import { expect, test, type Page } from '@playwright/test'

const FAC_A_ID = 'fac-alpha'
const FAC_B_ID = 'fac-beta'
const FAC_UNKNOWN_ID = 'fac-does-not-exist'

const FAC_A = {
  id: FAC_A_ID,
  facility_id: FAC_A_ID,
  name: 'Alpha Civic Center',
  facility_name: 'Alpha Civic Center',
  slug: 'alpha-civic-center',
  city: 'Pune',
  state: 'Maharashtra',
  address: 'MG Road, Pune',
  timezone: 'Asia/Kolkata',
  category: 'government_office',
  ownership_type: 'government',
  verification_status: 'verified',
  publication_status: 'published',
  partnership_status: 'active_partner',
  data_provenance: 'official',
  is_archived: false,
}

const FAC_B = {
  id: FAC_B_ID,
  facility_id: FAC_B_ID,
  name: 'Beta Municipal Office',
  facility_name: 'Beta Municipal Office',
  slug: 'beta-municipal-office',
  city: 'Jaipur',
  state: 'Rajasthan',
  address: 'MI Road, Jaipur',
  timezone: 'Asia/Kolkata',
  category: 'government_office',
  ownership_type: 'government',
  verification_status: 'verified',
  publication_status: 'draft',
  partnership_status: 'onboarding',
  data_provenance: 'official',
  is_archived: false,
}

function buildSummary(fac: typeof FAC_A, role: 'ADMIN' | 'FACILITY_MANAGER' = 'ADMIN') {
  return {
    facility: {
      id: fac.id,
      name: fac.name,
      slug: fac.slug,
      city: fac.city,
      state: fac.state,
      timezone: fac.timezone,
      category: fac.category,
      ownership_type: fac.ownership_type,
      verification_status: fac.verification_status,
      publication_status: fac.publication_status,
      partnership_status: fac.partnership_status,
      data_provenance: fac.data_provenance,
      is_archived: fac.is_archived,
    },
    caller_role: role,
    can_manage_facility: true,
    services_total: 1,
    services_available: 1,
    services_paused: 0,
    counters_total: 1,
    counters_active: 1,
    counters_staffed: 1,
    counters_paused: 0,
    counters_maintenance: 0,
    counters_inactive: 0,
    waiting_count: 0,
    called_count: 0,
    in_service_count: 0,
  }
}

function buildReadinessFailedForFacB() {
  return {
    facility_id: FAC_B_ID,
    partnership_status: 'onboarding',
    ready_for_activation: false,
    is_live_queue_eligible: false,
    failed_checks: [
      'active_facility_membership',
      'available_real_service',
      'active_counter_and_assignment',
    ],
    checks: [
      {
        code: 'non_simulated_facility',
        label: 'Non-simulated facility provenance',
        passed: true,
        detail: 'data_provenance=official',
      },
      {
        code: 'facility_active_not_archived',
        label: 'Facility active and not archived',
        passed: true,
        detail: 'Facility status is active and not archived.',
      },
      {
        code: 'verified_representative',
        label: 'Authorized representative verified by admin',
        passed: true,
        detail: 'Verified representative record found.',
      },
      {
        code: 'active_facility_membership',
        label: 'At least one active facility membership',
        passed: false,
        detail: 'Provision at least one active facility membership.',
      },
      {
        code: 'available_real_service',
        label: 'At least one available non-simulated service',
        passed: false,
        detail: 'Configure an active, available non-simulated service.',
      },
      {
        code: 'active_counter_and_assignment',
        label: 'Active counter with authorized operator assignment',
        passed: false,
        detail: 'Assign an active facility member to an active counter.',
      },
    ],
    public_visibility_checks: [
      {
        code: 'facility_published',
        label: 'Facility published in directory',
        passed: false,
        detail: 'publication_status=draft',
      },
      {
        code: 'city_allowlisted',
        label: 'City permitted by public allowlist',
        passed: true,
        detail: 'city_code=jaipur is permitted.',
      },
      {
        code: 'published_service_available',
        label: 'Published available non-simulated service',
        passed: false,
        detail: 'No available service is published yet.',
      },
    ],
  }
}

async function mockAuthUser(page: Page, role: 'ADMIN' | 'OPERATOR') {
  const user = {
    id: `user-${role.toLowerCase()}-012b`,
    email: `${role.toLowerCase()}.012b@example.org`,
    full_name: role === 'ADMIN' ? 'Admin Tester' : 'Alpha Manager',
    role,
    is_active: true,
    created_at: '2026-01-01T00:00:00Z',
  }
  await page.context().addCookies([
    { name: 'qb_csrf_token', value: 's.mock.sig', domain: '127.0.0.1', path: '/' },
    { name: 'qb_csrf_token', value: 's.mock.sig', domain: 'localhost', path: '/' },
  ])
  await page.route('**/api/v1/auth/csrf', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ csrf_token: 'mock-csrf-012b' }),
    })
  )
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(user) })
  )
  await page.route('**/api/v1/auth/refresh', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        access_token: 'fake-012b-token',
        token_type: 'bearer',
        expires_in: 3600,
        user,
      }),
    })
  )
  await page.route('**/api/v1/auth/google/config', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ enabled: false, client_id: null }),
    })
  )
  await page.route('**/api/v1/auth/admin/users**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
  )
}

interface MockOpts {
  isAdmin?: boolean
  staffDelayA?: number
}

async function mockTwoFacilityBackend(page: Page, opts: MockOpts = {}) {
  const isAdmin = opts.isAdmin ?? true
  const apiHits: string[] = []

  await page.route('**/api/v1/operations/me/scope**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user_id: isAdmin ? 'user-admin-012b' : 'user-operator-012b',
        global_role: isAdmin ? 'ADMIN' : 'OPERATOR',
        is_admin: isAdmin,
        memberships: isAdmin
          ? []
          : [
              {
                membership_id: 'mem-mgr-a',
                facility_id: FAC_A_ID,
                facility_name: FAC_A.name,
                facility_slug: FAC_A.slug,
                city: FAC_A.city,
                state: FAC_A.state,
                facility_role: 'FACILITY_MANAGER',
                assigned_service_id: null,
                partnership_status: FAC_A.partnership_status,
                publication_status: FAC_A.publication_status,
                data_provenance: FAC_A.data_provenance,
                active_counter_assignment: null,
              },
            ],
        legacy_simulated_service: null,
        admin_facilities: isAdmin ? [FAC_A, FAC_B] : [],
      }),
    })
  )

  await page.route('**/api/v1/operations/facilities/*/summary', (route) => {
    const url = route.request().url()
    apiHits.push(url)
    if (url.includes(`/${FAC_B_ID}/`)) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(buildSummary(FAC_B, isAdmin ? 'ADMIN' : 'FACILITY_MANAGER')),
      })
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(buildSummary(FAC_A, isAdmin ? 'ADMIN' : 'FACILITY_MANAGER')),
    })
  })

  await page.route('**/api/v1/facilities/*/memberships**', async (route) => {
    const url = route.request().url()
    apiHits.push(url)
    if (url.includes(`/${FAC_A_ID}/`) && opts.staffDelayA) {
      await new Promise((r) => setTimeout(r, opts.staffDelayA))
    }
    const items = url.includes(`/${FAC_B_ID}/`)
      ? [
          {
            id: 'mem-b-1',
            location_id: FAC_B_ID,
            user_id: 'u-beta',
            user_full_name: 'Beta Manager Jaipur',
            user_email: 'beta@jaipur.example.org',
            facility_role: 'FACILITY_MANAGER',
            assigned_service_id: null,
            is_active: true,
            revoked_at: null,
            created_at: '2026-01-01T00:00:00Z',
          },
        ]
      : [
          {
            id: 'mem-a-1',
            location_id: FAC_A_ID,
            user_id: 'u-alpha',
            user_full_name: 'Alpha Manager Pune',
            user_email: 'alpha@pune.example.org',
            facility_role: 'FACILITY_MANAGER',
            assigned_service_id: null,
            is_active: true,
            revoked_at: null,
            created_at: '2026-01-01T00:00:00Z',
          },
        ]
    try {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items, total: items.length, limit: 100, offset: 0 }),
      })
    } catch {
      // Request may already be aborted during rapid navigation
    }
  })

  await page.route('**/api/v1/facilities/*/counter-assignments**', async (route) => {
    apiHits.push(route.request().url())
    try {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [], total: 0, limit: 100, offset: 0 }),
      })
    } catch {
      // Ignore aborted
    }
  })

  await page.route('**/api/v1/operations/facilities/*/services', async (route) => {
    const url = route.request().url()
    apiHits.push(url)
    const services = url.includes(`/${FAC_B_ID}/`)
      ? [
          {
            id: 'svc-b-1',
            location_id: FAC_B_ID,
            name: 'Jaipur Birth Certificates',
            description: 'Municipal issuance',
            availability_status: 'available',
            verification_status: 'verified',
            publication_status: 'draft',
            data_provenance: 'official',
            is_live_queue_eligible: false,
            token_prefix: 'JBC',
            counters_active: 1,
            counters_staffed: 0,
            waiting_count: 0,
            in_service_count: 0,
            called_count: 0,
          },
        ]
      : [
          {
            id: 'svc-a-1',
            location_id: FAC_A_ID,
            name: 'Pune OPD Desk',
            description: 'Outpatient desk',
            availability_status: 'available',
            verification_status: 'verified',
            publication_status: 'published',
            data_provenance: 'official',
            is_live_queue_eligible: true,
            token_prefix: 'OPD',
            counters_active: 1,
            counters_staffed: 1,
            waiting_count: 0,
            in_service_count: 0,
            called_count: 0,
          },
        ]
    try {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(services),
      })
    } catch {
      // Ignore aborted
    }
  })

  await page.route('**/api/v1/operations/facilities/*/counters', async (route) => {
    const url = route.request().url()
    apiHits.push(url)
    const counters = url.includes(`/${FAC_B_ID}/`)
      ? [
          {
            id: 'ctr-b-1',
            service_id: 'svc-b-1',
            service_name: 'Jaipur Birth Certificates',
            name: 'Jaipur Counter B1',
            status: 'active',
            assigned_operator: null,
            active_session: null,
          },
        ]
      : [
          {
            id: 'ctr-a-1',
            service_id: 'svc-a-1',
            service_name: 'Pune OPD Desk',
            name: 'Pune Counter A1',
            status: 'active',
            assigned_operator: null,
            active_session: null,
          },
        ]
    try {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(counters),
      })
    } catch {
      // Ignore aborted
    }
  })

  // Control Center endpoints
  await page.route('**/api/v1/admin/partnerships/applications**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ items: [], total: 0, limit: 50, offset: 0 }),
    })
  )
  await page.route('**/api/v1/admin/partnerships/facilities/*/applications', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
  )
  await page.route(`**/api/v1/admin/partnerships/facilities/${FAC_B_ID}/readiness`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(buildReadinessFailedForFacB()),
    })
  )
  await page.route('**/api/v1/admin/directory/audit-logs**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ items: [], total: 0, limit: 20, offset: 0 }),
    })
  )
  await page.route(/\/api\/v1\/admin\/directory\/facilities(\?.*)?$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ items: [FAC_A, FAC_B], total: 2, limit: 100, offset: 0 }),
    })
  )
  await page.route(/\/api\/v1\/admin\/directory\/facilities\/([^/?]+)$/, (route) => {
    const m = route.request().url().match(/\/facilities\/([^/?]+)$/)
    const id = m ? decodeURIComponent(m[1]) : ''
    if (id === FAC_A_ID) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(FAC_A) })
    }
    if (id === FAC_B_ID) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(FAC_B) })
    }
    return route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ detail: 'Facility not found' }),
    })
  })

  return { apiHits }
}

test.describe('QB-012B — Facility-Scoped Navigation & Remediation Integrity', () => {
  test('1. Clicking remediation links from Control Partnerships loads Facility B (not stored Facility A)', async ({
    page,
  }) => {
    await page.addInitScript(
      ({ facA, lang }) => {
        sessionStorage.setItem('qb_partner_selected_facility_id', facA)
        localStorage.setItem('queless_language', lang)
      },
      { facA: FAC_A_ID, lang: 'en' }
    )
    await mockAuthUser(page, 'ADMIN')
    const { apiHits } = await mockTwoFacilityBackend(page)

    // Review Facility B in Control Partnerships while Facility A is stored in PartnerContext
    await page.goto(`/control/partnerships?facility=${FAC_B_ID}`)
    const summary = page.locator('#activation-blocked-summary')
    await expect(summary).toBeVisible()

    // 1a. Click Open Staff
    await summary.getByRole('link', { name: /Open Staff/ }).click()
    await expect(page).toHaveURL(new RegExp(`/partner/staff\\?facility=${FAC_B_ID}`))
    await expect(page.locator('#partner-facility-select')).toHaveValue(FAC_B_ID)
    await expect(page.getByText('Beta Manager Jaipur')).toBeVisible()
    await expect(page.getByText('Alpha Manager Pune')).toHaveCount(0)
    expect(apiHits.some((u) => u.includes(`/facilities/${FAC_B_ID}/memberships`))).toBe(true)

    // 1b. Go back to Control Partnerships and click Open Services
    await page.goto(`/control/partnerships?facility=${FAC_B_ID}`)
    await page.locator('#activation-blocked-summary').getByRole('link', { name: /Open Services/ }).click()
    await expect(page).toHaveURL(new RegExp(`/partner/services\\?facility=${FAC_B_ID}`))
    await expect(page.locator('#partner-facility-select')).toHaveValue(FAC_B_ID)
    await expect(page.getByText('Jaipur Birth Certificates')).toBeVisible()
    await expect(page.getByText('Pune OPD Desk')).toHaveCount(0)

    // 1c. Go back and click Open Counters
    await page.goto(`/control/partnerships?facility=${FAC_B_ID}`)
    await page.locator('#activation-blocked-summary').getByRole('link', { name: /Open Counters/ }).click()
    await expect(page).toHaveURL(new RegExp(`/partner/counters\\?facility=${FAC_B_ID}`))
    await expect(page.locator('#partner-facility-select')).toHaveValue(FAC_B_ID)
    await expect(page.getByText('Jaipur Counter B1')).toBeVisible()
    await expect(page.getByText('Pune Counter A1')).toHaveCount(0)

    // 1d. Refresh keeps Facility B
    await page.reload()
    await expect(page).toHaveURL(new RegExp(`/partner/counters\\?facility=${FAC_B_ID}`))
    await expect(page.locator('#partner-facility-select')).toHaveValue(FAC_B_ID)
    await expect(page.getByText('Jaipur Counter B1')).toBeVisible()

    // 1e. Manual switch to Facility A updates URL, then Back/Forward restores exact facilities
    await page.locator('#partner-facility-select').selectOption(FAC_A_ID)
    await expect(page).toHaveURL(new RegExp(`/partner/counters\\?facility=${FAC_A_ID}`))
    await expect(page.getByText('Pune Counter A1')).toBeVisible()
    await expect(page.getByText('Jaipur Counter B1')).toHaveCount(0)

    await page.goBack()
    await expect(page).toHaveURL(new RegExp(`/partner/counters\\?facility=${FAC_B_ID}`))
    await expect(page.getByText('Jaipur Counter B1')).toBeVisible()

    await page.goForward()
    await expect(page).toHaveURL(new RegExp(`/partner/counters\\?facility=${FAC_A_ID}`))
    await expect(page.getByText('Pune Counter A1')).toBeVisible()

    // 1f. Click Open Publication from Control Partnerships -> Facility B highlighted & targeted
    await page.goto(`/control/partnerships?facility=${FAC_B_ID}`)
    await page.getByTestId('public-visibility-checks').getByRole('link', { name: /Open Publication/ }).click()
    await expect(page).toHaveURL(new RegExp(`/control/directory/publication\\?facility=${FAC_B_ID}`))
    const targetCard = page.getByTestId('publication-target-facility')
    await expect(targetCard).toBeVisible()
    await expect(targetCard).toContainText('Beta Municipal Office')
    await expect(page.getByTestId(`publication-row-${FAC_B_ID}`)).toHaveAttribute('data-highlighted', 'true')
  })

  test('2. Unknown facility ID fails safely without redirecting or showing stale Facility A actions', async ({
    page,
  }) => {
    await page.addInitScript(({ facA }) => {
      sessionStorage.setItem('qb_partner_selected_facility_id', facA)
    }, { facA: FAC_A_ID })
    await mockAuthUser(page, 'ADMIN')
    await mockTwoFacilityBackend(page)

    await page.goto(`/partner/staff?facility=${FAC_UNKNOWN_ID}`)
    const banner = page.getByTestId('invalid-facility-banner')
    await expect(banner).toBeVisible()
    await expect(banner).toContainText(FAC_UNKNOWN_ID)
    await expect(page).toHaveURL(new RegExp(`/partner/staff\\?facility=${FAC_UNKNOWN_ID}`))
    await expect(page.getByText('Alpha Manager Pune')).toHaveCount(0)

    // Explicit user-initiated recovery resets cleanly to an authorized facility
    await page.getByTestId('btn-open-default-facility').click()
    await expect(page).toHaveURL(/\/partner\/staff$/)
    await expect(page.getByText('Alpha Manager Pune')).toBeVisible()
  })

  test('3. Facility Manager cannot open unauthorized Facility B via URL parameter', async ({
    page,
  }) => {
    await page.addInitScript(({ facA }) => {
      sessionStorage.setItem('qb_partner_selected_facility_id', facA)
    }, { facA: FAC_A_ID })
    await mockAuthUser(page, 'OPERATOR')
    const { apiHits } = await mockTwoFacilityBackend(page, { isAdmin: false })

    await page.goto(`/partner/services?facility=${FAC_B_ID}`)
    const banner = page.getByTestId('invalid-facility-banner')
    await expect(banner).toBeVisible()
    await expect(banner).toContainText(FAC_B_ID)
    await expect(page.getByText('Jaipur Birth Certificates')).toHaveCount(0)
    await expect(page.getByText('Pune OPD Desk')).toHaveCount(0)
    expect(apiHits.some((u) => u.includes(`/${FAC_B_ID}/services`))).toBe(false)
  })

  test('4. Hindi language persists across clicked remediation navigation and stale async response is ignored', async ({
    page,
  }) => {
    await page.addInitScript(({ facA }) => {
      sessionStorage.setItem('qb_partner_selected_facility_id', facA)
      localStorage.setItem('queless_language', 'hi')
    }, { facA: FAC_A_ID })
    await mockAuthUser(page, 'ADMIN')
    await mockTwoFacilityBackend(page, { staffDelayA: 350 })

    // Navigate from Control Partnerships in Hindi to Facility B staff
    await page.goto(`/control/partnerships?facility=${FAC_B_ID}`)
    await expect(page.locator('html')).toHaveAttribute('lang', 'hi')
    await page.locator('#activation-blocked-summary').getByRole('link', { name: /स्टाफ़ खोलें/ }).click()
    await expect(page).toHaveURL(new RegExp(`/partner/staff\\?facility=${FAC_B_ID}`))
    await expect(page.locator('html')).toHaveAttribute('lang', 'hi')
    await expect(page.getByText('Beta Manager Jaipur')).toBeVisible()

    // Rapid switch: start slow Facility A fetch, then immediately switch back to Facility B
    await page.locator('#partner-facility-select').selectOption(FAC_A_ID)
    await page.locator('#partner-facility-select').selectOption(FAC_B_ID)
    await expect(page.locator('#partner-facility-select')).toHaveValue(FAC_B_ID)
    await page.waitForTimeout(500)
    // Late Facility A response must NOT overwrite Facility B staff view
    await expect(page.getByText('Beta Manager Jaipur')).toBeVisible()
    await expect(page.getByText('Alpha Manager Pune')).toHaveCount(0)
    await expect(page.locator('html')).toHaveAttribute('lang', 'hi')
  })
})
