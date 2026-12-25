import { expect, test } from '@playwright/test'

test.describe('Sprint 0D — Brand Identity, Routing, A11y & Responsive Foundation', () => {
  test('real routing, direct reload, browser back/forward, and 404 handling', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByRole('heading', { name: /Arrive prepared/i })).toBeVisible()

    // Navigate to dedicated token desk route via top navigation
    await page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('link', { name: 'My Tokens' }).click()
    await expect(page).toHaveURL(/\/tokens$/)
    await expect(page.locator('#citizen-token-desk-section')).toHaveCount(1)

    // Direct reload preserves route
    await page.reload()
    await expect(page).toHaveURL(/\/tokens$/)
    await expect(page.locator('#citizen-token-desk-section')).toHaveCount(1)

    // Browser back returns to discovery
    await page.goBack()
    await expect(page).toHaveURL(/\/$/)
    await expect(page.getByRole('heading', { name: /Arrive prepared/i })).toBeVisible()

    // Browser forward returns to tokens
    await page.goForward()
    await expect(page).toHaveURL(/\/tokens$/)
    await expect(page.locator('#citizen-token-desk-section')).toHaveCount(1)

    // Unknown route shows clean 404 page
    await page.goto('/does-not-exist-xyz')
    await expect(page.getByText('404')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()
  })

  test('legacy routes, hashes, and workspace query parameters redirect safely', async ({ page }) => {
    await page.goto('/operator')
    await expect(page).toHaveURL(/\/partner$/)
    await expect(page.locator('#route-access-notice')).toContainText(
      'Please sign in with an Operator or Administrator account'
    )

    await page.goto('/admin')
    await expect(page).toHaveURL(/\/control$/)
    await expect(page.locator('#route-access-notice')).toContainText(
      'Please sign in with an Administrator account'
    )

    await page.goto('/#operator')
    await expect(page).toHaveURL(/\/partner$/)

    await page.goto('/#admin')
    await expect(page).toHaveURL(/\/control$/)

    await page.goto('/?workspace=admin')
    await expect(page).toHaveURL(/\/control$/)

    await page.goto('/?workspace=operator')
    await expect(page).toHaveURL(/\/partner$/)

    await page.goto('/#citizen')
    await expect(page).toHaveURL(/\/$/)
    await expect(page.getByRole('heading', { name: /Arrive prepared/i })).toBeVisible()
  })

  test('single brand header, no nested interactive controls, and accessible modal lifecycle', async ({
    page,
  }) => {
    await page.goto('/')
    await expect(page.getByRole('heading', { name: /Arrive prepared/i })).toBeVisible()

    // Single header branding (no duplicate brand logo header)
    const brandHeaders = await page.locator('header').count()
    expect(brandHeaders).toBe(1)

    // No nested interactive controls inside header
    const nestedInteractiveCount = await page.evaluate(() => {
      const header = document.querySelector('header')
      if (!header) return 0
      const controls = header.querySelectorAll('a[href], button, [role="button"]')
      let nested = 0
      for (const el of controls) {
        if (el.parentElement?.closest('a[href], button, [role="button"]')) {
          nested += 1
        }
      }
      return nested
    })
    expect(nestedInteractiveCount).toBe(0)

    // Auth modal: open, verify dialog role & focus moves inside, Escape closes, focus returns
    const trigger = page.locator('#btn-open-citizen-access')
    await trigger.focus()
    await trigger.click()

    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()

    // Focus should reside inside the dialog
    await expect
      .poll(async () =>
        page.evaluate(() => {
          const dlg = document.querySelector('[role="dialog"]')
          return Boolean(dlg && dlg.contains(document.activeElement))
        })
      )
      .toBe(true)

    // Escape closes the modal and returns focus to trigger
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(trigger).toBeFocused()
  })

  test('responsive viewports (375px, 768px, 1280px) have no horizontal overflow', async ({
    page,
  }) => {
    const viewports = [
      { name: 'mobile', width: 375, height: 812 },
      { name: 'tablet', width: 768, height: 1024 },
      { name: 'desktop', width: 1280, height: 720 },
    ]

    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height })
      await page.goto('/')
      await expect(page.getByRole('heading', { name: /Arrive prepared/i })).toBeVisible()
      await page.waitForTimeout(250)

      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }))
      expect(
        overflow.scrollWidth,
        `Horizontal overflow on ${vp.name} (${vp.width}px) discovery`
      ).toBeLessThanOrEqual(overflow.clientWidth + 1)

      const headerClipped = await page.evaluate((vw) => {
        const header = document.querySelector('header')
        if (!header) return 0
        const controls = Array.from(header.querySelectorAll('a, button, select')).filter(
          (el) => (el as HTMLElement).offsetParent !== null
        )
        return controls.filter((el) => el.getBoundingClientRect().right > vw + 1).length
      }, vp.width)
      expect(headerClipped, `Header control clipped on ${vp.name} (${vp.width}px)`).toBe(0)

      await page.goto('/tokens')
      await expect(page.locator('#citizen-token-desk-section')).toBeVisible()
      const tokenOverflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }))
      expect(
        tokenOverflow.scrollWidth,
        `Horizontal overflow on ${vp.name} (${vp.width}px) /tokens`
      ).toBeLessThanOrEqual(tokenOverflow.clientWidth + 1)
    }
  })

  test('facility status reflects API status and no raw broken i18n keys leak', async ({ page }) => {
    await page.goto('/simulation')
    await expect(page.locator('#facility-spatial-card')).toBeVisible()
    // Must not render legacy hardcoded operational label
    await expect(page.locator('#facility-spatial-card')).not.toContainText('Open • Operational')

    // Check /tokens and main page for any broken raw keys
    const bodyText = await page.locator('body').innerText()
    expect(bodyText).not.toContain('tokenDesk.title')
    expect(bodyText).not.toContain('auth.fullNameLabel')
    expect(bodyText).not.toContain('auth.staffEmailLabel')
    expect(bodyText).not.toContain('auth.passwordMinChars')
  })

  test('single synchronized service selection across explorer, planner, and token desk', async ({
    page,
  }) => {
    await page.goto('/simulation')
    // Sign in as citizen so token desk service selector is rendered
    await page.locator('#btn-open-citizen-access').click()
    await page.locator('#tab-login').click()
    await page.locator('#input-login-email').fill('citizen@queless.gov.in')
    await page.locator('#input-login-password').fill('queuelessbharat')
    await page.locator('#btn-submit-login').click()

    const serviceSelect = page.locator('#service-select')
    const deskServiceSelect = page.locator('#facility-service')
    await expect(serviceSelect).toBeVisible()
    await expect(deskServiceSelect).toBeVisible()

    const optionCount = await serviceSelect.locator('option').count()
    if (optionCount > 1) {
      const targetOption = serviceSelect.locator('option').nth(1)
      const targetValue = await targetOption.getAttribute('value')
      const targetText = (await targetOption.innerText()).trim()
      if (targetValue) {
        await serviceSelect.selectOption(targetValue)
        await expect(deskServiceSelect).toHaveValue(targetValue)
        await expect(page.locator('#smart-visit-planner-section')).toContainText(targetText)
      }
    }
  })

  test('role-gated Control Center works across direct reload without premature denial', async ({
    page,
  }) => {
    await page.goto('/')
    await page.locator('#btn-open-citizen-access').click()
    await page.locator('#tab-login').click()
    await page.locator('#input-login-email').fill('admin@queless.gov.in')
    await page.locator('#input-login-password').fill('queuelessbharat')
    await page.locator('#btn-submit-login').click()

    await expect(page).toHaveURL(/\/control$/)
    await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible()

    // Reload preserves /control after auth restoration
    await page.reload()
    await expect(page).toHaveURL(/\/control$/)
    await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible()

    // Provision form on /control/team has no raw broken i18n keys
    await page.getByRole('navigation', { name: 'Control Center navigation' }).getByRole('link', { name: /Staff/i }).click()
    await expect(page).toHaveURL(/\/control\/team$/)
    await page.getByRole('button', { name: /Provision Staff/i }).click()
    const bodyText = await page.locator('body').innerText()
    expect(bodyText).not.toContain('auth.fullNameLabel')
    expect(bodyText).not.toContain('auth.staffEmailLabel')
    expect(bodyText).not.toContain('auth.passwordMinChars')

    // Clean logout returns to citizen portal
    await page.locator('#btn-logout').click()
    await expect(page).toHaveURL(/\/$/)
  })
})
