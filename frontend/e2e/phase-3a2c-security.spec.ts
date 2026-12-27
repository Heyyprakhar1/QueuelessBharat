import { expect, test } from '@playwright/test'

test.describe('Phase 3A.2C — Frontend Network Timeout & CSP Security', () => {
  test('display board clears loading state cleanly on hung request and recovers', async ({ page }) => {
    let calls = 0
    await page.route('**/api/v1/display/board', async (route) => {
      calls += 1
      if (calls === 1) {
        // Hold first request longer than 10s fetchWithTimeout deadline (abort cleanly on teardown)
        await new Promise((resolve) => setTimeout(resolve, 12500))
        await route.abort().catch(() => {})
        return
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'Cache-Control': 'no-store' },
        body: JSON.stringify({
          facility: { name: 'Recovery Clinic', city: 'Pune', state: 'Maharashtra', timezone: 'Asia/Kolkata' },
          screen_label: 'Lobby TV',
          mode: 'live',
          is_simulated_preview: false,
          environment: 'development',
          is_production: false,
          generated_at: new Date().toISOString(),
          refresh_interval_seconds: 5,
          stale_after_seconds: 20,
          services: [{ name: 'OPD', waiting_count: 1, active_counters: 1 }],
          now_calling: [],
          in_service: [],
          next_waiting: [{ token_code: 'OPD-001', service_name: 'OPD' }],
          counts: { now_calling: 0, in_service: 0, waiting: 1 },
          limits: { now_calling: 12, in_service: 12, waiting: 20 },
        }),
      })
    })

    const fakeToken = `qbd_${'A'.repeat(43)}`
    await page.goto(`/display#${fakeToken}`, { waitUntil: 'domcontentloaded' })
    // Fragment must be stripped immediately (never left in URL)
    await expect(page).toHaveURL(/\/display$/)
    // Should recover cleanly after the hung first request times out at 10s
    await expect(page.getByText('OPD-001')).toBeVisible({ timeout: 22000 })
    expect(calls).toBeGreaterThanOrEqual(2)
  })
})
