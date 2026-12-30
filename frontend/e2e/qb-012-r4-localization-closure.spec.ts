import { expect, test, type Page } from '@playwright/test'

const FAC_ID = 'fac-r4-test-1'
const SVC_ID = 'svc-r4-opd-1'
const CTR_1_ID = 'ctr-r4-1'
const CTR_2_ID = 'ctr-r4-2'
const MEM_1_ID = 'mem-r4-1'
const APP_1_ID = 'app-r4-1'

async function setHindi(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('queless_language', 'hi')
  })
}

async function switchLanguage(page: Page, lang: 'en' | 'hi') {
  const select = page.locator('#language-select:visible').first()
  await select.selectOption(lang)
  await expect(page.locator('html')).toHaveAttribute('lang', lang)
}

function assertCleanHindi(text: string) {
  expect(text).not.toContain('सटीक')
  expect(text).not.toMatch(/[०-९]/)
}

async function mockAuthUser(page: Page, role: 'ADMIN' | 'OPERATOR' = 'ADMIN') {
  const user = {
    id: `user-${role.toLowerCase()}-r4`,
    email: `${role.toLowerCase()}.r4@example.org`,
    full_name: role === 'ADMIN' ? 'प्रशासक परीक्षण' : 'ऑपरेटर परीक्षण',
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
      body: JSON.stringify({ csrf_token: 'mock-csrf-r4' }),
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
        access_token: 'fake-r4-token',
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
  return user
}

async function mockPartnerBase(page: Page) {
  const facility = {
    id: FAC_ID,
    name: 'Pune Civic Center',
    slug: 'pune-civic-center',
    city: 'Pune',
    state: 'Maharashtra',
    timezone: 'Asia/Kolkata',
    category: 'government_office',
    ownership_type: 'government',
    verification_status: 'verified',
    publication_status: 'published',
    partnership_status: 'active_partner',
    data_provenance: 'official',
    is_archived: false,
  }
  const services = [
    {
      id: SVC_ID,
      location_id: FAC_ID,
      name: 'OPD Registration',
      description: 'General registration',
      availability_status: 'available',
      verification_status: 'verified',
      publication_status: 'published',
      data_provenance: 'official',
      is_live_queue_eligible: true,
      token_prefix: 'OPD',
      counters_active: 2,
      counters_staffed: 1,
      waiting_count: 1,
      in_service_count: 0,
      called_count: 1,
    },
  ]
  const counters = [
    {
      id: CTR_1_ID,
      service_id: SVC_ID,
      service_name: 'OPD Registration',
      name: 'Counter 1',
      status: 'active',
      assigned_operator: {
        membership_id: MEM_1_ID,
        user_id: 'op-1',
        user_full_name: 'Meera Kulkarni',
        user_email: 'meera@example.org',
      },
      active_session: {
        id: 'sess-r4-called-1',
        token_code: 'OPD-101',
        status: 'CALLED',
      },
    },
    {
      id: CTR_2_ID,
      service_id: SVC_ID,
      service_name: 'OPD Registration',
      name: 'Counter 2',
      status: 'active',
      assigned_operator: null,
      active_session: null,
    },
  ]
  const memberships = [
    {
      id: MEM_1_ID,
      location_id: FAC_ID,
      user_id: 'op-1',
      user_full_name: 'Meera Kulkarni',
      user_email: 'meera@example.org',
      facility_role: 'OPERATOR',
      assigned_service_id: SVC_ID,
      is_active: true,
      revoked_at: null,
      created_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'mem-r4-idle-2',
      location_id: FAC_ID,
      user_id: 'op-2',
      user_full_name: 'Rohan Deshmukh',
      user_email: 'rohan@example.org',
      facility_role: 'OPERATOR',
      assigned_service_id: SVC_ID,
      is_active: true,
      revoked_at: null,
      created_at: '2026-01-01T00:00:00Z',
    },
  ]

  await page.route('**/api/v1/operations/me/scope**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user_id: 'user-admin-r4',
        global_role: 'ADMIN',
        is_admin: true,
        memberships: [
          {
            membership_id: 'mem-admin-r4',
            facility_id: FAC_ID,
            facility_name: facility.name,
            facility_slug: facility.slug,
            city: facility.city,
            state: facility.state,
            facility_role: 'FACILITY_MANAGER',
            assigned_service_id: null,
            partnership_status: facility.partnership_status,
            publication_status: facility.publication_status,
            data_provenance: facility.data_provenance,
            active_counter_assignment: null,
          },
        ],
        legacy_simulated_service: null,
        admin_facilities: [facility],
      }),
    })
  )
  await page.route(`**/api/v1/operations/facilities/${FAC_ID}/summary`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        facility,
        caller_role: 'ADMIN',
        can_manage_facility: true,
        services_total: 1,
        services_available: 1,
        services_paused: 0,
        counters_total: 2,
        counters_active: 2,
        counters_staffed: 1,
        counters_paused: 0,
        counters_maintenance: 0,
        counters_inactive: 0,
        waiting_count: 1,
        called_count: 1,
        in_service_count: 0,
        public_app_base_url: 'https://queless.example.org',
        public_app_origin_status: 'ok',
        public_app_origin_warning: null,
      }),
    })
  )
  await page.route(`**/api/v1/operations/facilities/${FAC_ID}/services`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(services),
    })
  )
  await page.route(`**/api/v1/operations/facilities/${FAC_ID}/counters`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(counters),
    })
  )
  await page.route(`**/api/v1/facilities/${FAC_ID}/memberships**`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ items: memberships, total: memberships.length, limit: 100, offset: 0 }),
    })
  )
  await page.route(`**/api/v1/facilities/${FAC_ID}/counter-assignments**`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        items: [
          {
            id: 'ca-r4-1',
            counter_id: CTR_1_ID,
            facility_membership_id: MEM_1_ID,
            assigned_at: '2026-01-01T00:00:00Z',
            released_at: null,
          },
        ],
        total: 1,
        limit: 100,
        offset: 0,
      }),
    })
  )
  await page.route('**/api/v1/auth/admin/users**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([
        {
          id: 'op-new-3',
          email: 'anita.joshi@example.org',
          full_name: 'Anita Joshi',
          role: 'OPERATOR',
          is_active: true,
          created_at: '2026-01-01T00:00:00Z',
        },
      ]),
    })
  )
  return { facility, services, counters, memberships }
}

test.describe('QB-012-R4 — Localization Audit Closure Across Active Dialogs & Workflows', () => {
  test('1. Staff membership creation & access revocation dialogs render Hindi & restore English', async ({ page }) => {
    await setHindi(page)
    await mockAuthUser(page, 'ADMIN')
    await mockPartnerBase(page)

    await page.goto('/partner/staff')
    await expect(page.locator('html')).toHaveAttribute('lang', 'hi')
    await expect(page.getByText('Meera Kulkarni')).toBeVisible()

    // Open Add Staff Membership modal
    await page.getByRole('button', { name: 'स्टाफ़ सदस्य जोड़ें' }).click()
    const addDialog = page.locator('[aria-labelledby="add-staff-modal-title"]')
    await expect(addDialog).toBeVisible()
    const addTextHi = await addDialog.innerText()
    expect(addTextHi).toContain('स्टाफ़ सदस्यता जोड़ें')
    expect(addTextHi).toContain('सक्रिय स्टाफ़ खाता')
    expect(addTextHi).toContain('केंद्र भूमिका')
    expect(addTextHi).toContain('निर्धारित सेवा')
    expect(addTextHi).toContain('रद्द करें')
    expect(addTextHi).not.toContain('Add staff membership')
    expect(addTextHi).not.toContain('Active staff account')
    expect(addTextHi).not.toContain('Assigned service')
    assertCleanHindi(addTextHi)
    await addDialog.getByRole('button', { name: 'रद्द करें' }).click()

    // Open Revoke Access confirmation dialog for unassigned operator Rohan Deshmukh
    await page.getByRole('button', { name: 'Rohan Deshmukh के लिए अधिक कार्रवाइयाँ' }).click()
    await page.getByRole('menuitem', { name: /पहुँच रद्द करें/ }).click()
    const revokeDialog = page.locator('[aria-labelledby="revoke-staff-modal-title"]')
    await expect(revokeDialog).toBeVisible()
    const revokeTextHi = await revokeDialog.innerText()
    expect(revokeTextHi).toContain('Rohan Deshmukh की पहुँच रद्द करें?')
    expect(revokeTextHi).toContain('तुरंत रद्द हो जाती है')
    expect(revokeTextHi).toContain('कारण (वैकल्पिक)')
    expect(revokeTextHi).toContain('रद्द करने की पुष्टि करें')
    expect(revokeTextHi).not.toContain('Revoke access for')
    expect(revokeTextHi).not.toContain('Confirm revoke')
    assertCleanHindi(revokeTextHi)
    await revokeDialog.getByRole('button', { name: 'रद्द करें' }).click()

    // Restore English and verify exact English restoration
    await switchLanguage(page, 'en')
    await page.getByRole('button', { name: 'Add staff member' }).click()
    await expect(page.locator('#add-staff-modal-title')).toHaveText('Add staff membership')
    await page.locator('[aria-labelledby="add-staff-modal-title"]').getByRole('button', { name: 'Cancel' }).click()
  })

  test('2. Counter assignment & token handoff dialogs render Hindi & restore English', async ({ page }) => {
    await setHindi(page)
    await mockAuthUser(page, 'ADMIN')
    await mockPartnerBase(page)

    await page.goto('/partner/counters')
    await expect(page.locator('html')).toHaveAttribute('lang', 'hi')
    await expect(page.getByText('Counter 1')).toBeVisible()
    await expect(page.getByText('Counter 2')).toBeVisible()

    // Assign operator dialog on Counter 2
    await page.getByRole('button', { name: 'ऑपरेटर असाइन करें' }).first().click()
    const assignDialog = page.locator('[aria-labelledby="assign-counter-title"]')
    await expect(assignDialog).toBeVisible()
    const assignTextHi = await assignDialog.innerText()
    expect(assignTextHi).toContain('ऑपरेटर असाइन करें — Counter 2')
    expect(assignTextHi).toContain('स्टाफ़ सदस्य')
    expect(assignTextHi).toContain('अनजाने विस्थापन')
    expect(assignTextHi).not.toContain('Assign operator — Counter 2')
    expect(assignTextHi).not.toContain('Staff member')
    assertCleanHindi(assignTextHi)
    await assignDialog.getByRole('button', { name: 'रद्द करें' }).click()

    // Token handoff dialog on Counter 1 (active token OPD-101)
    await page.getByRole('button', { name: 'अन्य काउंटर पर भेजें' }).first().click()
    const handoffDialog = page.locator('[aria-labelledby="ctr-handoff-title"]')
    await expect(handoffDialog).toBeVisible()
    const handoffTextHi = await handoffDialog.innerText()
    expect(handoffTextHi).toContain('टोकन OPD-101 हैंड ऑफ़ करें')
    expect(handoffTextHi).toContain('गंतव्य काउंटर')
    expect(handoffTextHi).toContain('हैंड ऑफ़ की पुष्टि करें')
    expect(handoffTextHi).not.toContain('Hand off token')
    expect(handoffTextHi).not.toContain('Destination counter')
    expect(handoffTextHi).not.toContain('Confirm handoff')
    assertCleanHindi(handoffTextHi)
    await handoffDialog.getByRole('button', { name: 'रद्द करें' }).click()

    // Restore English
    await switchLanguage(page, 'en')
    await page.getByRole('button', { name: 'Hand off' }).first().click()
    await expect(page.locator('#ctr-handoff-title')).toContainText('Hand off token OPD-101')
  })

  test('3. Token cancellation & permanent removal warning render Hindi & restore English', async ({ page }) => {
    await setHindi(page)
    await mockAuthUser(page, 'ADMIN')
    await mockPartnerBase(page)

    const deskPayload = {
      service: { id: SVC_ID, name: 'OPD Registration', location_id: FAC_ID },
      my_active_session: {
        id: 'sess-r4-called-1',
        service_id: SVC_ID,
        user_id: 'Aarav Sharma',
        token_code: 'OPD-101',
        status: 'CALLED',
        counter_id: CTR_1_ID,
        counter_name: 'Counter 1',
        checked_in_at: '2026-12-30T04:00:00Z',
        called_at: '2026-12-30T04:05:00Z',
        issued_date: '2026-12-30',
        position: 0,
      },
      active_session: {
        id: 'sess-r4-called-1',
        service_id: SVC_ID,
        user_id: 'Aarav Sharma',
        token_code: 'OPD-101',
        status: 'CALLED',
        counter_id: CTR_1_ID,
        counter_name: 'Counter 1',
        checked_in_at: '2026-12-30T04:00:00Z',
        called_at: '2026-12-30T04:05:00Z',
        issued_date: '2026-12-30',
        position: 0,
      },
      active_sessions: [],
      waiting_sessions: [],
      waiting_count: 0,
      total_active_counters: 2,
      caller_counter_id: CTR_1_ID,
      caller_counter_name: 'Counter 1',
    }
    await page.route('**/api/v1/queue/services/*/desk**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(deskPayload),
      })
    )
    await page.route('**/api/v1/queue/operator/desk**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(deskPayload),
      })
    )

    await page.goto('/partner/queue')
    await expect(page.locator('html')).toHaveAttribute('lang', 'hi')
    await expect(page.getByTestId('active-token-code')).toHaveText('OPD-101')

    // Open cancel token warning dialog (do NOT confirm!)
    await page.locator('#btn-operator-cancel-called').click()
    const cancelDialog = page.locator('[aria-labelledby="operator-cancel-dialog-title"]')
    await expect(cancelDialog).toBeVisible()
    const cancelTextHi = await cancelDialog.innerText()
    expect(cancelTextHi).toContain('टोकन OPD-101 रद्द करें?')
    expect(cancelTextHi).toContain('स्थायी रूप से हट जाएगा')
    expect(cancelTextHi).toContain('टोकन बनाए रखें')
    expect(cancelTextHi).toContain('रद्द करने की पुष्टि करें')
    expect(cancelTextHi).not.toContain('Cancel token')
    expect(cancelTextHi).not.toContain('removes the token from the active queue permanently')
    expect(cancelTextHi).not.toContain('Confirm cancel')
    assertCleanHindi(cancelTextHi)
    await cancelDialog.getByRole('button', { name: 'टोकन बनाए रखें' }).click()

    // Open no-show warning dialog
    await page.locator('#btn-operator-no-show').click()
    const noShowDialog = page.locator('[aria-labelledby="operator-no-show-dialog-title"]')
    await expect(noShowDialog).toBeVisible()
    const noShowTextHi = await noShowDialog.innerText()
    expect(noShowTextHi).toContain('OPD-101')
    expect(noShowTextHi).toContain('अंतिम कार्रवाई')
    expect(noShowTextHi).toContain('बुलाया हुआ रखें')
    expect(noShowTextHi).not.toContain('Confirm no-show for')
    expect(noShowTextHi).not.toContain('Keep called')
    assertCleanHindi(noShowTextHi)
    await noShowDialog.getByRole('button', { name: 'बुलाया हुआ रखें' }).click()

    // Restore English
    await switchLanguage(page, 'en')
    await page.locator('#btn-operator-cancel-called').click()
    await expect(page.locator('#operator-cancel-dialog-title')).toContainText('Cancel token OPD-101?')
  })

  test('4. Display creation & one-time link instructions render Hindi & restore English', async ({ page }) => {
    await setHindi(page)
    await mockAuthUser(page, 'ADMIN')
    await mockPartnerBase(page)

    const inventory = {
      live_eligible: true,
      live_blockers: [],
      preview_eligible: false,
      preview_environment_allowed: false,
      preview_blockers: [],
      active_count: 0,
      max_active_tokens: 5,
      default_expiry_days: 7,
      max_expiry_days: 30,
      live_services: [{ id: SVC_ID, name: 'OPD Registration' }],
      preview_services: [],
      items: [],
    }
    await page.route(`**/api/v1/operations/facilities/${FAC_ID}/display-tokens**`, async (route) => {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON()
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({
            token: 'mock-onetime-secret-r4',
            display_base_url: 'https://display.example.org',
            display_origin_warning: null,
            credential: {
              id: 'disp-r4-1',
              label: body.label,
              mode: body.mode,
              status: 'active',
              allowed_service_ids: [],
              allowed_service_names: [],
              expires_at: '2027-01-06T00:00:00Z',
              created_at: '2026-12-30T00:00:00Z',
              last_seen_at: null,
              revoked_at: null,
            },
          }),
        })
        return
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(inventory),
      })
    })

    await page.goto('/partner/displays')
    await expect(page.locator('html')).toHaveAttribute('lang', 'hi')
    const formTextHi = await page.locator('form').first().innerText()
    expect(formTextHi).toContain('स्क्रीन लेबल')
    expect(formTextHi).toContain('वैधता')
    expect(formTextHi).toContain('डिस्प्ले मोड')
    expect(formTextHi).toContain('लाइव कतार डिस्प्ले')
    expect(formTextHi).toContain('डिस्प्ले लिंक बनाएँ')
    expect(formTextHi).not.toContain('Screen label')
    expect(formTextHi).not.toContain('Display mode')
    expect(formTextHi).not.toContain('Live queue display')
    expect(formTextHi).not.toContain('Create display link')
    assertCleanHindi(formTextHi)

    // Create mocked display credential (zero real backend mutation)
    await page.getByTestId('input-display-label').fill('Main Lobby TV')
    await page.getByTestId('btn-create-display').click()

    const secretPanel = page.getByTestId('display-onetime-secret')
    await expect(secretPanel).toBeVisible()
    const secretTextHi = await secretPanel.innerText()
    expect(secretTextHi).toContain('एक बार वाला डिस्प्ले लिंक बना: Main Lobby TV')
    expect(secretTextHi).toContain('लाइव डिस्प्ले')
    expect(secretTextHi).toContain('इस लिंक को अभी कॉपी करें')
    expect(secretTextHi).toContain('सुरक्षित HTTPS लिंक')
    expect(secretTextHi).not.toContain('One-time display link created')
    expect(secretTextHi).not.toContain('Copy this link now')
    expect(secretTextHi).not.toContain('Live Display')
    assertCleanHindi(secretTextHi)

    // Restore English
    await switchLanguage(page, 'en')
    await expect(secretPanel).toContainText('One-time display link created: Main Lobby TV')
    await expect(secretPanel).toContainText('Live Display')
  })

  test('5. Partnership application management renders Hindi & restores English', async ({ page }) => {
    await setHindi(page)
    await mockAuthUser(page, 'ADMIN')

    const facility = {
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
      publication_status: 'published',
      partnership_status: 'onboarding',
      data_provenance: 'official',
      is_archived: false,
    }
    const app = {
      id: APP_1_ID,
      location_id: FAC_ID,
      official_facility_name: 'Pune Civic Center',
      representative_name: 'Vikram Patil',
      work_email: 'vikram@pune.gov.in',
      official_contact_phone: '+91-20-55551234',
      status: 'submitted',
      representative_verified: false,
      evidence_reference: 'AUTH-REF-2026',
      notes: 'Submitted via official desk',
      created_at: '2026-12-29T10:00:00Z',
      updated_at: '2026-12-29T10:00:00Z',
      facility_name: 'Pune Civic Center',
      facility_city: 'Pune',
      facility_partnership_status: 'onboarding',
      facility_data_provenance: 'official',
    }

    await page.route('**/api/v1/admin/partnerships/applications**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [app], total: 1, limit: 50, offset: 0 }),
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
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([app]),
      })
    )
    await page.route(`**/api/v1/admin/partnerships/facilities/${FAC_ID}/readiness`, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          facility_id: FAC_ID,
          partnership_status: 'onboarding',
          ready_for_activation: false,
          is_live_queue_eligible: false,
          failed_checks: ['active_counter_and_assignment'],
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
              detail: '2 available non-simulated service(s).',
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
        }),
      })
    )
    await page.route('**/api/v1/admin/directory/audit-logs**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [], total: 0, limit: 20, offset: 0 }),
      })
    )

    await page.goto('/control/partnerships')
    await expect(page.locator('html')).toHaveAttribute('lang', 'hi')
    await expect(page.getByText('दर्ज आवेदन (1)')).toBeVisible()

    const pageTextHi = await page.locator('main').innerText()
    expect(pageTextHi).toContain('स्पष्ट जीवन-चक्र परिवर्तन')
    expect(pageTextHi).toContain('संचालन तैयारी जाँच सूची')
    expect(pageTextHi).toContain('प्रतिनिधि सत्यापित करें')
    expect(pageTextHi).toContain('साझेदारी सक्रिय करें')
    expect(pageTextHi).toContain('आवेदन जोड़ें')
    expect(pageTextHi).not.toContain('Explicit lifecycle transitions')
    expect(pageTextHi).not.toContain('Recorded applications (1)')
    expect(pageTextHi).not.toContain('Verify representative')
    expect(pageTextHi).not.toContain('Add application')
    assertCleanHindi(pageTextHi)

    // Open New Application dialog
    await page.getByRole('button', { name: 'आवेदन जोड़ें' }).click()
    const createDialog = page.locator('[aria-labelledby="create-app-title"]')
    await expect(createDialog).toBeVisible()
    const createTextHi = await createDialog.innerText()
    expect(createTextHi).toContain('नया साझेदारी आवेदन (प्रशासक सहायता प्राप्त)')
    expect(createTextHi).toContain('केंद्र का आधिकारिक नाम')
    expect(createTextHi).toContain('अधिकृत प्रतिनिधि')
    expect(createTextHi).toContain('आधिकारिक कार्य ईमेल')
    expect(createTextHi).not.toContain('New partnership application (admin-assisted)')
    expect(createTextHi).not.toContain('Official facility name')
    assertCleanHindi(createTextHi)
    await createDialog.getByRole('button', { name: 'रद्द करें' }).click()

    // Open Verify Representative dialog
    await page.getByRole('button', { name: 'प्रतिनिधि सत्यापित करें' }).click()
    const verifyDialog = page.locator('[aria-labelledby="verify-rep-title"]')
    await expect(verifyDialog).toBeVisible()
    const verifyTextHi = await verifyDialog.innerText()
    expect(verifyTextHi).toContain('अधिकृत प्रतिनिधि सत्यापित करें')
    expect(verifyTextHi).toContain('Vikram Patil')
    expect(verifyTextHi).toContain('Pune Civic Center')
    expect(verifyTextHi).not.toContain('Verify authorized representative')
    assertCleanHindi(verifyTextHi)
    await verifyDialog.getByRole('button', { name: 'रद्द करें' }).click()

    // Restore English
    await switchLanguage(page, 'en')
    await expect(page.getByText('Recorded applications (1)')).toBeVisible()
    await expect(page.getByText('Explicit lifecycle transitions')).toBeVisible()
  })
})
