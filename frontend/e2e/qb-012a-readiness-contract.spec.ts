import { expect, test, type Page } from '@playwright/test'

const FAC_ID = 'fac-qb012a-1'

async function setHindi(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('queless_language', 'hi')
  })
}

async function switchLanguage(page: Page, lang: 'en' | 'hi') {
  await page.locator('#language-select:visible').first().selectOption(lang)
  await expect(page.locator('html')).toHaveAttribute('lang', lang)
}

async function mockAuthUser(page: Page, role: 'ADMIN' | 'OPERATOR') {
  const user = {
    id: `user-${role.toLowerCase()}-012a`,
    email: `${role.toLowerCase()}.012a@example.org`,
    full_name: role === 'ADMIN' ? 'प्रशासक परीक्षण' : 'प्रबंधक परीक्षण',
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
      body: JSON.stringify({ csrf_token: 'mock-csrf-012a' }),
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
        access_token: 'fake-012a-token',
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
}

function buildCanonicalFacility(overrides: Record<string, unknown> = {}) {
  return {
    id: FAC_ID,
    name: 'Pune Civic Center',
    slug: 'pune-civic-center',
    city: 'Pune',
    state: 'Maharashtra',
    address: 'MG Road',
    timezone: 'Asia/Kolkata',
    category: 'government_office',
    ownership_type: 'government',
    verification_status: 'verified',
    publication_status: 'draft',
    partnership_status: 'onboarding',
    data_provenance: 'official',
    is_archived: false,
    ...overrides,
  }
}

function buildAllFailedReadiness() {
  return {
    facility_id: FAC_ID,
    partnership_status: 'onboarding',
    ready_for_activation: false,
    is_live_queue_eligible: false,
    failed_checks: [
      'non_simulated_facility',
      'facility_active_not_archived',
      'verified_representative',
      'active_facility_membership',
      'available_real_service',
      'active_counter_and_assignment',
      'future_server_policy_check',
    ],
    checks: [
      {
        code: 'non_simulated_facility',
        label: 'Non-simulated facility provenance',
        passed: false,
        detail: 'Simulated records can never become operational partners.',
      },
      {
        code: 'facility_active_not_archived',
        label: 'Facility active and not archived',
        passed: false,
        detail: 'status=inactive, is_archived=True',
      },
      {
        code: 'verified_representative',
        label: 'Authorized representative verified by admin',
        passed: false,
        detail: 'Requires a verified partnership application representative.',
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
      {
        code: 'future_server_policy_check',
        label: 'Future policy attestation',
        passed: false,
        detail: 'Pending future policy rollout.',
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
        passed: false,
        detail: 'city_code=pune is not in DIRECTORY_PUBLIC_CITIES.',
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

function buildAllPassedReadiness() {
  return {
    facility_id: FAC_ID,
    partnership_status: 'onboarding',
    ready_for_activation: true,
    is_live_queue_eligible: true,
    failed_checks: [],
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
        passed: true,
        detail: 'Active staff/manager membership present.',
      },
      {
        code: 'available_real_service',
        label: 'At least one available non-simulated service',
        passed: true,
        detail: '3 available non-simulated service(s).',
      },
      {
        code: 'active_counter_and_assignment',
        label: 'Active counter with authorized operator assignment',
        passed: true,
        detail: 'Active counter assigned to an active facility member.',
      },
    ],
    public_visibility_checks: [
      {
        code: 'facility_published',
        label: 'Facility published in directory',
        passed: true,
        detail: 'publication_status=published',
      },
      {
        code: 'city_allowlisted',
        label: 'City permitted by public allowlist',
        passed: true,
        detail: 'city_code=pune is permitted.',
      },
      {
        code: 'published_service_available',
        label: 'Published available non-simulated service',
        passed: true,
        detail: 'At least one available service is published.',
      },
    ],
  }
}

test.describe('QB-012A — Partnership Readiness Contract Alignment', () => {
  test('1. Control Partnerships renders all canonical failed checks, links, public visibility & unknown fallback in HI/EN', async ({
    page,
  }) => {
    await setHindi(page)
    await mockAuthUser(page, 'ADMIN')

    const facility = buildCanonicalFacility()
    await page.route('**/api/v1/admin/partnerships/applications**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [], total: 0, limit: 50, offset: 0 }),
      })
    )
    await page.route('**/api/v1/admin/directory/facilities**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [facility], total: 1, limit: 100, offset: 0 }),
      })
    )
    await page.route(`**/api/v1/admin/partnerships/facilities/${FAC_ID}/applications`, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
    )
    await page.route(`**/api/v1/admin/partnerships/facilities/${FAC_ID}/readiness`, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(buildAllFailedReadiness()),
      })
    )
    await page.route('**/api/v1/admin/directory/audit-logs**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [], total: 0, limit: 20, offset: 0 }),
      })
    )

    await page.goto(`/control/partnerships?facility=${FAC_ID}`)
    await expect(page.locator('html')).toHaveAttribute('lang', 'hi')

    // Activation remains strictly disabled when readiness fails
    await expect(page.locator('#btn-transition-active_partner')).toBeDisabled()

    // Activation-blocked summary shows Hindi labels, dynamic values & exact remediation links
    const summary = page.locator('#activation-blocked-summary')
    await expect(summary).toBeVisible()
    const summaryHi = await summary.innerText()
    expect(summaryHi).toContain('गैर-सिमुलेटेड केंद्र डेटा स्रोत')
    expect(summaryHi).toContain('सिमुलेटेड रिकॉर्ड कभी भी वास्तविक संचालन पार्टनर नहीं बन सकते।')
    expect(summaryHi).toContain('केंद्र सक्रिय और असंग्रहीत')
    expect(summaryHi).toContain('स्थिति: inactive')
    expect(summaryHi).toContain('संग्रहीत: हाँ')
    expect(summaryHi).toContain('प्रशासक द्वारा सत्यापित अधिकृत प्रतिनिधि')
    expect(summaryHi).toContain('कम से कम एक सक्रिय केंद्र सदस्यता')
    expect(summaryHi).toContain('कम से कम एक उपलब्ध गैर-सिमुलेटेड सेवा')
    expect(summaryHi).toContain('अधिकृत ऑपरेटर नियुक्ति वाला सक्रिय काउंटर')
    // Unknown future code falls back honestly verbatim
    expect(summaryHi).toContain('Future policy attestation')
    expect(summaryHi).toContain('Pending future policy rollout.')
    expect(summaryHi).not.toContain('सटीक')
    expect(summaryHi).not.toMatch(/[०-९]/)

    await expect(summary.locator(`a[href="/partner/staff?facility=${FAC_ID}"]`)).toHaveText(/स्टाफ़ खोलें/)
    await expect(summary.locator(`a[href="/partner/services?facility=${FAC_ID}"]`)).toHaveText(/सेवाएँ खोलें/)
    await expect(summary.locator(`a[href="/partner/counters?facility=${FAC_ID}"]`)).toHaveText(/काउंटर खोलें/)
    await expect(
      summary.locator(`a[href="/control/directory/facilities/${FAC_ID}"]`)
    ).toHaveText(/निर्देशिका रिकॉर्ड खोलें/)

    // Public visibility checks localized with admin remediation links
    const pubList = page.getByTestId('public-visibility-checks')
    await expect(pubList).toBeVisible()
    const pubHi = await pubList.innerText()
    expect(pubHi).toContain('निर्देशिका में प्रकाशित केंद्र')
    expect(pubHi).toContain('अभी सार्वजनिक निर्देशिका में प्रकाशित नहीं है (ड्राफ़्ट)।')
    expect(pubHi).toContain('सार्वजनिक अनुमत सूची में शहर')
    expect(pubHi).toContain('pune')
    expect(pubHi).toContain('प्रकाशित उपलब्ध गैर-सिमुलेटेड सेवा')
    expect(pubHi).toContain('अभी कोई उपलब्ध सेवा प्रकाशित नहीं है।')
    await expect(pubList.locator(`a[href="/control/directory/publication?facility=${FAC_ID}"]`)).toBeVisible()
    await expect(
      pubList.locator(`a[href="/control/directory/services?facility=${FAC_ID}"]`)
    ).toBeVisible()

    // Restore English and verify original contract wording & links
    await switchLanguage(page, 'en')
    const summaryEn = await summary.innerText()
    expect(summaryEn).toContain('Facility active and not archived')
    expect(summaryEn).toContain('status=inactive, is_archived=True')
    expect(summaryEn).toContain('At least one active facility membership')
    expect(summaryEn).toContain('At least one available non-simulated service')
    expect(summaryEn).toContain('Active counter with authorized operator assignment')
    expect(summaryEn).toContain('Future policy attestation')
    await expect(summary.locator(`a[href="/partner/staff?facility=${FAC_ID}"]`)).toHaveText(/Open Staff/)
    await expect(summary.locator(`a[href="/partner/services?facility=${FAC_ID}"]`)).toHaveText(/Open Services/)
    await expect(summary.locator(`a[href="/partner/counters?facility=${FAC_ID}"]`)).toHaveText(/Open Counters/)
    await expect(page.locator('#btn-transition-active_partner')).toBeDisabled()
  })

  test('2. Control Partnerships renders all canonical passed checks with dynamic count & enables activation', async ({
    page,
  }) => {
    await setHindi(page)
    await mockAuthUser(page, 'ADMIN')

    const facility = buildCanonicalFacility({ publication_status: 'published' })
    await page.route('**/api/v1/admin/partnerships/applications**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [], total: 0, limit: 50, offset: 0 }),
      })
    )
    await page.route('**/api/v1/admin/directory/facilities**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [facility], total: 1, limit: 100, offset: 0 }),
      })
    )
    await page.route(`**/api/v1/admin/partnerships/facilities/${FAC_ID}/applications`, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
    )
    await page.route(`**/api/v1/admin/partnerships/facilities/${FAC_ID}/readiness`, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(buildAllPassedReadiness()),
      })
    )
    await page.route('**/api/v1/admin/directory/audit-logs**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [], total: 0, limit: 20, offset: 0 }),
      })
    )

    await page.goto(`/control/partnerships?facility=${FAC_ID}`)
    await expect(page.locator('html')).toHaveAttribute('lang', 'hi')

    // Activation enabled only when server reports ready_for_activation: true
    await expect(page.locator('#btn-transition-active_partner')).toBeEnabled()
    await expect(page.locator('#activation-blocked-summary')).toHaveCount(0)

    const mainHi = await page.locator('main').innerText()
    expect(mainHi).toContain('डेटा स्रोत: आधिकारिक')
    expect(mainHi).toContain('केंद्र सक्रिय स्थिति में है और संग्रहीत नहीं है।')
    expect(mainHi).toContain('सत्यापित प्रतिनिधि रिकॉर्ड उपलब्ध है।')
    expect(mainHi).toContain('सक्रिय स्टाफ़ या प्रबंधक सदस्यता उपलब्ध है।')
    expect(mainHi).toContain('3 उपलब्ध गैर-सिमुलेटेड सेवाएँ।')
    expect(mainHi).toContain('एक सक्रिय काउंटर सक्रिय केंद्र सदस्य को नियुक्त है।')
    expect(mainHi).toContain('सार्वजनिक निर्देशिका में प्रकाशित है।')
    expect(mainHi).toContain('शहर कोड pune सार्वजनिक अनुमति सूची में शामिल है।')
    expect(mainHi).toContain('कम से कम एक उपलब्ध सेवा प्रकाशित है।')

    // Passed checks must not show remediation links
    await expect(page.locator('main a[href="/partner/staff"]')).toHaveCount(0)
    await expect(page.locator('main a[href="/partner/services"]')).toHaveCount(0)
    await expect(page.locator('main a[href="/partner/counters"]')).toHaveCount(0)
  })

  test('3. Partner Settings respects manager role permissions (no /control links) and localizes public visibility checks', async ({
    page,
  }) => {
    await setHindi(page)
    await mockAuthUser(page, 'OPERATOR')

    const facility = buildCanonicalFacility({
      partnership_status: 'active_partner',
      publication_status: 'draft',
    })

    await page.route('**/api/v1/operations/me/scope**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user_id: 'user-operator-012a',
          global_role: 'OPERATOR',
          is_admin: false,
          memberships: [
            {
              membership_id: 'mem-mgr-012a',
              facility_id: FAC_ID,
              facility_name: facility.name,
              facility_slug: facility.slug,
              city: facility.city,
              state: facility.state,
              facility_role: 'FACILITY_MANAGER',
              assigned_service_id: null,
              partnership_status: 'active_partner',
              publication_status: 'draft',
              data_provenance: 'official',
              active_counter_assignment: null,
            },
          ],
          legacy_simulated_service: null,
          admin_facilities: [],
        }),
      })
    )
    await page.route(`**/api/v1/operations/facilities/${FAC_ID}/summary`, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          facility,
          caller_role: 'FACILITY_MANAGER',
          can_manage_facility: true,
          services_total: 1,
          services_available: 1,
          services_paused: 0,
          counters_total: 1,
          counters_active: 1,
          counters_staffed: 0,
          counters_paused: 0,
          counters_maintenance: 0,
          counters_inactive: 0,
          waiting_count: 0,
          called_count: 0,
          in_service_count: 0,
        }),
      })
    )
    await page.route(`**/api/v1/operations/facilities/${FAC_ID}/settings`, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          facility_id: FAC_ID,
          timezone: 'Asia/Kolkata',
          operating_hours: {},
          advisory_no_show_minutes: null,
          operational_support_contact: null,
        }),
      })
    )
    await page.route(`**/api/v1/operations/facilities/${FAC_ID}/readiness`, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ...buildAllFailedReadiness(),
          partnership_status: 'active_partner',
        }),
      })
    )

    await page.goto('/partner/settings')
    await expect(page.locator('html')).toHaveAttribute('lang', 'hi')

    const main = page.locator('main')
    await expect(main.getByText('कम से कम एक सक्रिय केंद्र सदस्यता', { exact: true })).toBeVisible()
    const mainHi = await main.innerText()
    expect(mainHi).toContain('कम से कम एक सक्रिय केंद्र सदस्यता')
    expect(mainHi).toContain('अभी सार्वजनिक निर्देशिका में प्रकाशित नहीं है (ड्राफ़्ट)।')
    expect(mainHi).toContain('शहर कोड pune अभी DIRECTORY_PUBLIC_CITIES अनुमति सूची में नहीं है।')
    expect(mainHi).toContain('Future policy attestation')

    // Facility manager gets partner remediation links ONLY — never /control/* admin links!
    await expect(main.locator(`a[href="/partner/staff?facility=${FAC_ID}"]`)).toBeVisible()
    await expect(main.locator(`a[href="/partner/services?facility=${FAC_ID}"]`)).toBeVisible()
    await expect(main.locator(`a[href="/partner/counters?facility=${FAC_ID}"]`)).toBeVisible()
    await expect(main.locator(`a[href="/control/directory/facilities/${FAC_ID}"]`)).toHaveCount(0)
    await expect(main.locator(`a[href="/control/directory/publication?facility=${FAC_ID}"]`)).toHaveCount(0)
    await expect(
      main.locator(`a[href="/control/directory/services?facility=${FAC_ID}"]`)
    ).toHaveCount(0)

    // Restore English
    await switchLanguage(page, 'en')
    await expect(main).toContainText('Not yet published in the public directory (Draft).')
    await expect(main).toContainText('city_code=pune is not in DIRECTORY_PUBLIC_CITIES.')
    await expect(main.locator(`a[href="/partner/counters?facility=${FAC_ID}"]`)).toHaveText(/Open Counters/)
  })
})
