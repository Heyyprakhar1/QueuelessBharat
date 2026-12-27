import { expect, test } from '@playwright/test'

test.describe('Phase 3A.5 Refinements: EN/HI Scope, Migration, Display i18n & Touch Targets', () => {
  test('saved retired Marathi preference migrates safely to English without losing theme', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem('queless_language', 'mr')
      localStorage.setItem('queless_theme', 'dark')
    })

    await page.goto('/')
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await expect(page.locator('html')).toHaveClass(/dark/)
    await expect(page.locator('#language-select')).toHaveValue('en')
    await expect(page.locator('h1')).toContainText('Arrive prepared. Spend less time waiting.')

    const migrated = await page.evaluate(() => localStorage.getItem('queless_language'))
    expect(migrated).toBe('en')

    const options = await page
      .locator('#language-select option')
      .evaluateAll((els) => els.map((e) => (e as HTMLOptionElement).value))
    expect(options).toEqual(['en', 'hi'])
  })

  test('standalone public display supports EN/HI switching cleanly across TV and mobile', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 })
    await page.goto('/display')

    const langSelect = page.locator('#display-language-select')
    await expect(langSelect).toBeVisible()
    const options = await langSelect
      .locator('option')
      .evaluateAll((els) => els.map((e) => (e as HTMLOptionElement).value))
    expect(options).toEqual(['en', 'hi'])

    await expect(page.getByRole('heading', { name: /Open Authorized Display Link/i })).toBeVisible()

    // Switch to Hindi and confirm zero horizontal overflow & persistence
    await langSelect.selectOption('hi')
    await expect(page.locator('html')).toHaveAttribute('lang', 'hi')
    await expect(page.getByRole('heading', { name: /अधिकृत डिस्प्ले लिंक खोलें/i })).toBeVisible()
    expect(await page.evaluate(() => localStorage.getItem('queless_language'))).toBe('hi')

    for (const vp of [
      { width: 1920, height: 1080 },
      { width: 1280, height: 720 },
      { width: 375, height: 812 },
    ]) {
      await page.setViewportSize(vp)
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      )
      expect(overflow, `Display overflow in Hindi at ${vp.width}x${vp.height}`).toBeLessThanOrEqual(
        2
      )
    }
  })

  test('homepage View directory link meets >=44px mobile touch target and Hindi has zero overflow', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/')

    const dirLink = page.getByRole('link', { name: /View directory/i })
    await expect(dirLink).toBeVisible()
    const box = await dirLink.boundingBox()
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)

    await page.locator('#language-select').selectOption('hi')
    for (const width of [320, 375, 1280]) {
      await page.setViewportSize({ width, height: 812 })
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      )
      expect(overflow, `Homepage Hindi overflow at ${width}px`).toBeLessThanOrEqual(2)
    }
  })

  test('Partner and Control shells expose EN/HI selector cleanly on unauthorized/guard views', async ({
    page,
  }) => {
    await page.goto('/partner')
    const pSelect = page.locator('#language-select')
    await expect(pSelect).toBeVisible()
    await pSelect.selectOption('hi')
    await expect(page.locator('html')).toHaveAttribute('lang', 'hi')
    await expect(page.locator('header').getByRole('link', { name: 'नागरिक पोर्टल', exact: true })).toBeVisible()

    await page.goto('/control')
    const cSelect = page.locator('#language-select')
    await expect(cSelect).toBeVisible()
    await expect(cSelect).toHaveValue('hi')
    await expect(page.locator('header').getByRole('link', { name: 'नागरिक पोर्टल', exact: true })).toBeVisible()

    await cSelect.selectOption('en')
    await expect(page.locator('header').getByRole('link', { name: 'Citizen Portal', exact: true })).toBeVisible()
  })
})
