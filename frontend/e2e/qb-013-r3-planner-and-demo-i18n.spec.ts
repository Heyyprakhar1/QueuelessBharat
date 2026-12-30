import { expect, test, type Page } from '@playwright/test'

async function mockSimulationBase(page: Page) {
  await page.route('**/api/v1/auth/google/config', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ enabled: false, client_id: null }),
    })
  )
  await page.route('**/api/v1/auth/refresh', (route) =>
    route.fulfill({
      status: 401,
      contentType: 'application/json',
      body: JSON.stringify({ detail: 'Unauthenticated' }),
    })
  )
  await page.route('**/api/v1/locations/cities', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(['Pune']) })
  )
  await page.route(/\/api\/v1\/locations(\?.*)?$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([
        {
          id: 'loc-r3-fc',
          name: 'Fergusson College Campus Office',
          city: 'Pune',
          state: 'Maharashtra',
          address: 'FC Road, Pune',
          category: 'college',
          status: 'active',
        },
      ]),
    })
  )
  await page.route(/\/api\/v1\/services(\?.*)?$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([
        {
          id: 'svc-r3-adm',
          location_id: 'loc-r3-fc',
          name: 'Admissions & Merit List Verification',
          description: 'Document verification and academic admission seat clearance',
          avg_service_time_seconds: 240,
          is_active: true,
        },
      ]),
    })
  )
  await page.route('**/api/v1/services/*/queue-status', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        service: {
          id: 'svc-r3-adm',
          location_id: 'loc-r3-fc',
          name: 'Admissions & Merit List Verification',
          description: 'Document verification and academic admission seat clearance',
        },
        people_ahead: 4,
        active_counters: 2,
        queue_state: { waiting_count: 4, in_service_count: 2, active_counters: 2 },
        estimated_wait: {
          is_available: true,
          lower_minutes: 8,
          upper_minutes: 16,
          expected_minutes: 12,
          confidence: 'HIGH',
          sample_size: 16,
          freshness_seconds: 1790,
          model_version: 'v1',
        },
        is_simulated: false,
      }),
    })
  )
}

test.describe('QB-013-R3 — Smart Visit Planner Expiry & Controlled Demo Hindi Copy', () => {
  test('1. Planner expires fresh recommendation past 1800s, hides live confidence, preserves checklist selection, and localizes to Hindi', async ({
    page,
  }) => {
    const startMs = Date.now()
    await page.clock.install({ time: startMs })
    await mockSimulationBase(page)
    await page.route('**/api/v1/services/*/visit-plan', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          service_id: 'svc-r3-adm',
          service_name: 'Admissions & Merit List Verification',
          location_name: 'Fergusson College Campus Office',
          city: 'Pune',
          is_simulated: false,
          arrival_window: {
            is_recommended: true,
            confidence: 'HIGH',
            window_start_minutes: 10,
            window_end_minutes: 20,
            suggested_arrival_text: 'Within 10–20 minutes',
            data_freshness_seconds: 1790,
            assumptions: ['Assumes active counter count (2 open desks) remains consistent.'],
            disclaimer: 'Deterministic estimate only.',
          },
          document_checklist: {
            service_id: 'svc-r3-adm',
            service_name: 'Admissions & Merit List Verification',
            has_verified_checklist: true,
            verification_status: 'VERIFIED',
            source_title: 'Official College Notice',
            verification_date: '2026-10-12',
            items: [
              {
                id: 'mark_sheet',
                name: 'Original Mark Sheet',
                description: 'Physical mark sheet copy',
                requirement_type: 'ORIGINAL_ONLY',
                is_mandatory: true,
                is_conditional: false,
              },
            ],
          },
        }),
      })
    )

    await page.goto('/simulation')
    const planner = page.locator('#smart-visit-planner-section')
    await expect(planner.getByText('Suggested Arrival Window')).toBeVisible()
    await expect(planner.getByText(/Model Confidence: High/i)).toBeVisible()

    // Check document item before expiry
    const docCheckbox = page.locator('#doc-check-mark_sheet')
    await docCheckbox.check()
    await expect(docCheckbox).toBeChecked()

    // Advance clock past 1800s (1790 + 20 = 1810s) -> auto-expires!
    await page.clock.runFor(20_000)
    await expect(planner.getByText('Suggested Arrival Window')).toHaveCount(0)
    await expect(planner.getByText(/Model Confidence/i)).toHaveCount(0)
    await expect(planner).toContainText(/Arrival recommendation expired/i)

    // Checklist selection remains completely intact
    await expect(docCheckbox).toBeChecked()

    // Switch to Hindi and confirm localized expiry text + controlled demo description
    await page.locator('#language-select').selectOption('hi')
    await expect(planner).toContainText('आगमन सुझाव हटा दिया गया है')
    await expect(page.locator('#demo-wait-projection')).toContainText(
      'दस्तावेज़ों की जाँच और प्रवेश के लिए सीट की पुष्टि'
    )

    // Switch back to English and verify original demo description preserved
    await page.locator('#language-select').selectOption('en')
    await expect(page.locator('#demo-wait-projection')).toContainText(
      'Document verification and academic admission seat clearance'
    )
  })
})
