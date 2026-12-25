import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'

const password = 'e2e-only-password'
const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`

async function signUp(page: Page) {
  const email = `${unique()}@example.com`
  await page.goto('/register')
  await page.getByLabel('Name').fill('Ada')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByRole('heading', { name: 'Monitors', exact: true })).toBeVisible()
  return email
}

async function addMonitor(page: Page, name: string, path = `/${unique()}`) {
  await page.getByRole('button', { name: 'Add monitor' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Address').fill(`http://target.test${path}`)
  await dialog.getByLabel('Name').fill(name)
  await dialog.getByRole('button', { name: 'Add monitor' }).click()
  await expect(dialog).toBeHidden()
  return { path, answer: (status: number) => fetch(`http://127.0.0.1:3401${path}?${status}`, { method: 'POST' }) }
}

/** The page polls every 15 seconds; reloading keeps the test fast. */
const eventually = (page: Page, check: () => Promise<void>) =>
  expect(async () => {
    await page.reload()
    await check()
  }).toPass({ timeout: 15_000 })

async function expectAccessible(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(', ')}`)).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 'horizontal overflow').toBeLessThanOrEqual(0)
}

test('account: register, log out and log back in', async ({ page }) => {
  const email = await signUp(page)
  await page.getByRole('button', { name: 'Log out' }).click()
  await expect(page).toHaveURL('/login')
  await page.goto('/incidents')
  await expect(page).toHaveURL('/login')

  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill('wrong password')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('alert')).toHaveText('Wrong email or password')
  await page.getByLabel('Password').fill(password)
  await page.keyboard.press('Enter')
  await expect(page.getByText('Nothing to watch yet')).toBeVisible()
})

test('a site goes down and recovers', async ({ page }) => {
  await signUp(page)
  const site = await addMonitor(page, 'Shop')
  await page.getByRole('link', { name: 'Shop' }).click()
  const header = page.getByRole('main')
  await eventually(page, () => expect(header.getByText('Up', { exact: true })).toBeVisible({ timeout: 1000 }))

  await site.answer(503)
  await eventually(page, () => expect(header.getByText('Down', { exact: true })).toBeVisible({ timeout: 1000 }))
  await expect(page.getByRole('heading', { name: 'Ongoing' })).toBeVisible()
  await expect(page.getByText('Error response 503')).toBeVisible()

  await site.answer(200)
  await eventually(page, () => expect(page.getByText('Recovered')).toBeVisible({ timeout: 1000 }))
  await expect(header.getByText('Up', { exact: true })).toBeVisible()
})

test('monitors: validate, edit, pause, resume and delete', async ({ page }) => {
  await signUp(page)
  await page.getByRole('button', { name: 'Add monitor' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Address').fill('http://169.254.169.254/latest/meta-data')
  await dialog.getByLabel('Name').fill('Metadata')
  await page.keyboard.press('Enter')
  await expect(dialog.getByLabel('Address')).toHaveAccessibleDescription(/Only public HTTP or HTTPS addresses/)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()

  await addMonitor(page, 'Blog')
  await page.getByRole('link', { name: 'Blog' }).click()
  await page.getByRole('button', { name: 'Edit' }).click()
  await dialog.getByLabel('Name').fill('Journal')
  await dialog.getByLabel('Check every').selectOption('15 minutes')
  await dialog.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByRole('heading', { name: 'Journal' })).toBeVisible()
  await expect(page.getByText('GET every 15 minutes')).toBeVisible()

  await page.getByRole('button', { name: 'Pause' }).click()
  await expect(page.getByText('Paused', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Check now' })).toBeDisabled()
  await page.getByRole('button', { name: 'Resume' }).click()
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible()

  await page.getByRole('button', { name: 'Delete' }).click()
  await dialog.getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByText('Nothing to watch yet')).toBeVisible()
})

test('publishes a status page for anonymous visitors', async ({ page, browser }) => {
  await signUp(page)
  const site = await addMonitor(page, 'Internal name')
  const slug = unique()
  await page.getByRole('link', { name: 'Status pages' }).click()
  await page.getByRole('button', { name: 'New status page' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Title').fill('Acme status')
  await dialog.getByLabel('Address', { exact: true }).fill(slug)
  await dialog.getByRole('checkbox', { name: 'Internal name' }).check()
  await dialog.getByRole('textbox', { name: /^Public name/ }).fill('Website')
  await dialog.getByRole('button', { name: 'Create page' }).click()
  await expect(page.getByText('Draft')).toBeVisible()

  const visitor = await (await browser.newContext()).newPage()
  await visitor.goto(`/s/${slug}`)
  await expect(visitor.getByText('does not exist or is not published')).toBeVisible()

  await page.getByRole('button', { name: 'Edit' }).click()
  await dialog.getByLabel('Publish this page').check()
  await dialog.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText('Published')).toBeVisible()
  await eventually(visitor, () => expect(visitor.getByText('All services are working')).toBeVisible({ timeout: 1000 }))
  await expect(visitor.getByRole('heading', { name: 'Website' })).toBeVisible()
  const text = await visitor.content()
  for (const secret of ['Internal name', 'target.test', site.path]) expect(text).not.toContain(secret)
})

test('language choice is saved with the account', async ({ page }) => {
  await signUp(page)
  await page.goto('/account')
  await page.getByLabel('Language').selectOption('Español')
  await expect(page.getByRole('heading', { name: 'Cuenta', exact: true })).toBeVisible()
  await expect(page.getByText('Guardado')).toBeVisible()
  await page.evaluate(() => localStorage.clear())
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Monitores' })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', 'es')
})

test('theme follows the system until it is chosen, and the choice is kept @phone', async ({ page }) => {
  const html = page.locator('html')
  const toggle = page.getByRole('button', { name: 'Dark mode' })
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/login')
  await expect(html).toHaveAttribute('data-theme', 'dark')
  await expectAccessible(page)
  await toggle.click()
  await expect(html).toHaveAttribute('data-theme', 'light')
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  // A second press while the circle is still growing takes the theme back.
  await toggle.click()
  await expect(html).toHaveAttribute('data-theme', 'dark')
  await page.keyboard.press('Enter')
  await expect(html).toHaveAttribute('data-theme', 'light')
  await page.reload()
  await expect(html).toHaveAttribute('data-theme', 'light')
})

test('every page is accessible and fits the screen @phone', async ({ page, isMobile }) => {
  await page.goto('/login')
  await expectAccessible(page)
  await signUp(page)
  await expectAccessible(page)
  const site = await addMonitor(page, 'A monitor with a rather long name that has to fit')
  await site.answer(500)
  await page.getByRole('button', { name: 'Add monitor' }).click()
  await expectAccessible(page)
  await page.keyboard.press('Escape')
  await page.getByRole('link', { name: /rather long/ }).click()
  await eventually(page, () => expect(page.getByRole('heading', { name: 'Ongoing' })).toBeVisible({ timeout: 1000 }))
  await expect(page.locator('.recharts-surface').first()).toBeVisible()
  await expectAccessible(page)
  for (const name of ['Incidents', 'Status pages', 'Ada']) {
    if (isMobile) await page.getByRole('button', { name: 'Menu' }).click()
    await page.getByRole('navigation').getByRole('link', { name }).click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(name === 'Ada' ? 'Account' : name)
    await expectAccessible(page)
  }
})

for (const colorScheme of ['light', 'dark'] as const) {
  test(`demo: explore, be refused and sign up, in ${colorScheme} @phone`, async ({ page, isMobile }) => {
    const openMenu = async () => {
      if (isMobile) await page.getByRole('button', { name: 'Menu' }).click()
    }
    const refused = page.getByRole('alert').filter({ hasText: 'The demo is read-only' })
    const dialog = page.getByRole('dialog')
    await page.emulateMedia({ colorScheme })
    await page.goto('/login')
    await page.getByRole('button', { name: 'View demo' }).click()
    await expect(page.getByText('You are in the demo')).toBeVisible()
    await expect(page.getByText('1 site is down')).toBeVisible()
    await expectAccessible(page)

    await page.getByRole('button', { name: 'Add monitor' }).click()
    await dialog.getByLabel('Address').fill('https://example.com')
    await dialog.getByLabel('Name').fill('Mine')
    await dialog.getByRole('button', { name: 'Add monitor' }).click()
    await expect(dialog.getByRole('alert')).toContainText('The demo is read-only')
    await expectAccessible(page)
    await page.keyboard.press('Escape')

    await page.getByRole('link', { name: 'Payments API' }).click()
    await expect(page.locator('.recharts-surface').first()).toBeVisible()
    await page.getByRole('button', { name: 'Check now' }).click()
    await expect(refused.getByRole('link', { name: 'Create an account' })).toBeVisible()
    await expectAccessible(page)

    for (const name of ['Incidents', 'Status pages', 'Demo']) {
      await openMenu()
      await page.getByRole('navigation').getByRole('link', { name, exact: true }).click()
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(name === 'Demo' ? 'Account' : name)
      await expectAccessible(page)
    }
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(refused).toBeVisible()
    await page.getByLabel('Language').selectOption('Español')
    await page.reload()
    await expect(page.getByText('Estás en la demo')).toBeVisible()
    await page.getByLabel('Idioma').selectOption('English')

    await page.goto('/s/live_demo')
    await expect(page.getByText('1 service is down')).toBeVisible()
    await expectAccessible(page)

    await page.goto('/')
    await page.getByRole('main').getByRole('link', { name: 'Create an account' }).click()
    await page.getByLabel('Name').fill('Ada')
    await page.getByLabel('Email').fill(`${unique()}@example.com`)
    await page.getByLabel('Password').fill(password)
    await page.getByRole('button', { name: 'Create account' }).click()
    await expect(page.getByText('Nothing to watch yet')).toBeVisible()
    await expect(page.getByText('You are in the demo')).toBeHidden()
  })
}

test('demo: signing out returns to the sign-in page', async ({ page }) => {
  await page.goto('/login')
  await page.getByRole('button', { name: 'View demo' }).click()
  await page.getByRole('button', { name: 'Log out' }).click()
  await expect(page).toHaveURL('/login')
  await expect(page.getByRole('button', { name: 'View demo' })).toBeVisible()
})
